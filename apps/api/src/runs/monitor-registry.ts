import { Inject, Injectable } from '@nestjs/common';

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
import type { MonitorDelayReason } from './monitor-run.service';
import { MonitorStore } from './monitor-store';

/** Routes a path to its source and runs the operations that sources share. */
@Injectable()
export class MonitorRegistry {
  constructor(
    @Inject(MONITOR_SOURCES)
    private readonly sources: ReadonlyArray<MonitorSource>,
  ) {}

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
    const store = new MonitorStore(tx);
    const stopped = await store.stop({ ...scope, id }, 'stopped');
    await this.end(tx, store);

    return stopped;
  }

  /** Expires every due monitor of the Chat. */
  async expireDue(tx: Db, scope: MonitorScope): Promise<void> {
    const store = new MonitorStore(tx);
    await store.expireDue(scope);
    await this.end(tx, store);
  }

  /** The caller owns the Chat lock. Archive and Chat deletion both end every live monitor. */
  async archive(tx: Db, scope: MonitorScope): Promise<void> {
    const store = new MonitorStore(tx);
    await store.archive(scope);
    await this.end(tx, store);
  }

  async withdraw(
    tx: Db,
    scope: MonitorScope,
    batch: { readonly monitorId: string; readonly deliveryId: string },
  ): Promise<boolean> {
    const store = new MonitorStore(tx);

    const withdrawn = await store.withdraw(
      { ...scope, id: batch.monitorId },
      batch.deliveryId,
    );

    await this.end(tx, store);

    if (withdrawn === undefined) return false;

    await this.sources
      .find(({ kind }) => kind === withdrawn.sourceKind)
      ?.withdrawn(tx, withdrawn.id);

    return true;
  }

  private async end(tx: Db, store: MonitorStore): Promise<void> {
    const ended = store.takeEnded();

    for (const source of this.sources) {
      const own = ended.filter(({ sourceKind }) => sourceKind === source.kind);

      if (own.length) await source.end(tx, own);
    }
  }
}
