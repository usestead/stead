import {
  Inject,
  Injectable,
  type OnApplicationBootstrap,
  type Type,
} from '@nestjs/common';
import type { ModuleRef } from '@nestjs/core';

import { contributionsTo } from '../features/registry';

import type { Monitor } from '../db/schema';
import type { Db } from '../db/tenant-db.service';
import {
  MONITOR_SOURCES,
  type AttachMonitor,
  type MonitorBatch,
  type MonitorBatchSelection,
  type MonitorInspection,
  type MonitorScope,
  type MonitorSource,
} from './monitor-source';
import {
  MONITOR_SOURCE_POINT,
  type MonitorSourceContribution,
} from './monitor-source-point';
import type { MonitorDelayReason } from './monitor-run.service';
import { MonitorStore, type MonitorEndSink } from './monitor-store';

/**
 * Builds each contributed source in contribution order, with the dependencies
 * of the module that owns `ModuleRef`. Read at provider construction, after
 * the process entry installed the features. A source whose `kind` differs from
 * its contribution fails the startup, because routing reads `source.kind`.
 */
export function createMonitorSources(
  moduleRef: ModuleRef,
): Promise<Array<MonitorSource>> {
  return Promise.all(
    contributionsTo(MONITOR_SOURCE_POINT).map(({ kind, provider }) => {
      if (!isInjectable(provider))
        throw new Error(`Monitor source "${kind}" has no provider class.`);

      return moduleRef.create(provider).then((source) => {
        if (source.kind !== kind)
          throw new Error(
            `Monitor source "${kind}" builds a source of kind "${source.kind}".`,
          );

        return source;
      });
    }),
  );
}

/** `ModuleRef.create` takes Nest's `Type`, which the SDK cannot import. */
function isInjectable(
  provider: MonitorSourceContribution['provider'],
): provider is Type<MonitorSource> {
  return typeof provider === 'function';
}

/** Routes a path to its source and runs the operations that sources share. */
@Injectable()
export class MonitorRegistry implements OnApplicationBootstrap {
  constructor(
    @Inject(MONITOR_SOURCES)
    private readonly sources: ReadonlyArray<MonitorSource>,
  ) {}

  /** A source built by `ModuleRef.create` gets no lifecycle hook of its own. */
  async onApplicationBootstrap(): Promise<void> {
    for (const source of this.sources) await source.start?.();
  }

  readonly attach: AttachMonitor = (context, input) => {
    const source = this.sources.find((candidate) =>
      candidate.claims(input.path),
    );

    return source === undefined
      ? Promise.resolve({ status: 'error', type: 'invalid_path' })
      : source.attach(context, input);
  };

  async batches(
    tx: Db,
    scope: MonitorScope,
    now: Date,
    selection?: MonitorBatchSelection,
  ): Promise<Array<MonitorBatch>> {
    const batches = (
      await Promise.all(
        this.sources.map((source) => source.batches(tx, scope, now, selection)),
      )
    ).flat();

    return batches.sort(
      (a, b) =>
        a.eligibleAt.getTime() - b.eligibleAt.getTime() ||
        a.monitorId.localeCompare(b.monitorId),
    );
  }

  /** False means `batches` has nothing to deliver, deny or expire. */
  hasRetirable(tx: Db, scope: MonitorScope): Promise<boolean> {
    return new MonitorStore(tx, this.end).hasRetirable(scope);
  }

  async inspect(
    tx: Db,
    rows: ReadonlyArray<Monitor>,
    now: Date,
    delay: MonitorDelayReason | null,
  ): Promise<Array<MonitorInspection>> {
    const views = new Map<string, MonitorInspection>();

    for (const source of this.sources) {
      const own = rows.filter(({ sourceKind }) => sourceKind === source.kind);

      if (own.length)
        for (const view of await source.inspect(tx, own, now, delay))
          views.set(view.id, view);
    }

    return rows.flatMap(({ id }) => views.get(id) ?? []);
  }

  async stop(tx: Db, scope: MonitorScope, id: string): Promise<boolean> {
    return new MonitorStore(tx, this.end).stop({ ...scope, id }, 'stopped');
  }

  /** Expires every due monitor of the Chat. */
  async expireDue(tx: Db, scope: MonitorScope): Promise<void> {
    await new MonitorStore(tx, this.end).expireDue(scope);
  }

  /** The caller owns the Chat lock. Archive and Chat deletion both end every live monitor. */
  async archive(tx: Db, scope: MonitorScope): Promise<void> {
    await new MonitorStore(tx, this.end).archive(scope);
  }

  async withdraw(
    tx: Db,
    scope: MonitorScope,
    batch: { readonly monitorId: string; readonly deliveryId: string },
  ): Promise<boolean> {
    const withdrawn = await new MonitorStore(tx, this.end).withdraw(
      { ...scope, id: batch.monitorId },
      batch.deliveryId,
    );

    if (withdrawn === undefined) return false;

    await this.sources
      .find(({ kind }) => kind === withdrawn.sourceKind)
      ?.withdrawn(tx, withdrawn.id);

    return true;
  }

  /** The sink of every store this registry opens: each source gets its own ended monitors. */
  readonly end: MonitorEndSink = async (tx, ended) => {
    for (const source of this.sources) {
      const own = ended.filter(({ sourceKind }) => sourceKind === source.kind);

      if (own.length) await source.end(tx, own);
    }
  };

  list(tx: Db, scope: MonitorScope): Promise<Array<Monitor>> {
    return new MonitorStore(tx, this.end).list(scope);
  }
}
