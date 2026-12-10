import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';

import {
  chatDeliveries,
  type BashMonitor,
  type ChatDelivery,
  type ChatJob,
} from '../db/schema';
import {
  bindOwnerRunner,
  TenantDbService,
  type Db,
  type TenantRunner,
} from '../db/tenant-db.service';
import { configuredCredentials } from '../instance-config/configured-credentials';
import {
  InstanceConfigService,
  type InstanceConfigReader,
} from '../instance-config/instance-config.service';
import { MachineConnector } from '../machines/machine-connector.service';
import {
  bashMonitorsChannel,
  type BashMonitorJob,
} from '../queue/generated/queue-protocol';
import { QUEUE, defineQueue, type Queue } from '../queue/queue';
import type { MonitorBatchSelection } from '../runs/monitor-source';
import { TOOL_PERMISSION_POLICY } from '../tools/permission-policy.module';
import { type CompiledPolicy } from '../tools/permissions';
import { type ToolContext } from '../tools/types';
import { allowsBashMonitorSource } from './bash-registry/bash-monitor-admission';
import {
  observeBashJob,
  readBashExcerpt,
  type BashExcerptRange,
} from './bash-registry/bash-monitor-capture';
import {
  BashMonitorStore,
  eligibleMonitorBatches,
  MAX_MONITOR_SECONDS,
} from './bash-registry/bash-monitor-store';
import { ChatJobsRepository } from './chat-jobs.repository';

export const BASH_MONITOR_QUEUE = defineQueue<BashMonitorJob>({
  name: bashMonitorsChannel.address,
  options: bashMonitorsChannel.options,
  parse: (data) => bashMonitorsChannel.payload.parse(data),
});

type Key = Pick<BashMonitorJob, 'id' | 'chatId' | 'ownerUserId'>;

// A delivery must remain recoverable for the longest possible batch lifetime,
// including after the source has settled and no longer appears in job probes.
const DELIVERY_RETRY_SECONDS = 30;

const DELIVERY_RETRY = {
  retryDelay: DELIVERY_RETRY_SECONDS,
  retryLimit: Math.ceil(MAX_MONITOR_SECONDS / DELIVERY_RETRY_SECONDS),
  retryBackoff: false,
};

@Injectable()
export class BashMonitorObserver {
  @Inject(TOOL_PERMISSION_POLICY)
  private readonly policy!: CompiledPolicy;

  constructor(
    @Inject(QUEUE)
    private readonly queue: Pick<Queue, 'enqueue'>,
    @Inject(TenantDbService)
    private readonly tenantDb: TenantRunner,
    @Inject(MachineConnector)
    private readonly machines: Pick<MachineConnector, 'jobsClient'>,
    @Inject(InstanceConfigService)
    private readonly config: InstanceConfigReader,
  ) {}

  /** A watched launch reserves its expiry even before confirmation. */
  async arrange(tx: Db, monitor: BashMonitor): Promise<void> {
    await this.schedule(tx, monitor, 'expire', monitor.expiresAt);

    if (monitor.observeAt !== null)
      await this.schedule(tx, monitor, 'observe', monitor.observeAt);
  }

  async confirm(job: ChatJob, id?: string): Promise<BashMonitor | undefined> {
    const context = this.context(job);

    return context.ownerDb.run(async (tx) => {
      const store = new BashMonitorStore(tx);

      const candidate =
        id === undefined
          ? await store.reconcilableForJob(job)
          : await store.find({ ...job, id });

      if (!candidate || candidate.jobId !== job.id) return undefined;

      if (!allowsBashMonitorSource(context, job.seq)) {
        await store.stop(candidate, 'denied');

        return undefined;
      }

      if (id === undefined && candidate.observeAt !== null) {
        // Retry the same due pointer. The queue key coalesces queued work,
        // and the observation's cursor fence rejects any late duplicate.
        await this.schedule(tx, candidate, 'observe', candidate.observeAt);

        return candidate;
      }

      const confirmed = await store.confirmLaunch(job, candidate.id);

      if (confirmed) await this.arrange(tx, confirmed);

      return confirmed ?? (await store.find(candidate));
    });
  }

  async expire(key: Key): Promise<void> {
    await this.tenantDb.runAs(key.ownerUserId, (tx) =>
      new BashMonitorStore(tx).expireDue(key),
    );
  }

  async observe(pointer: BashMonitorJob): Promise<void> {
    const context = this.context(pointer);

    const candidate = await context.ownerDb.run(async (tx) => {
      const store = new BashMonitorStore(tx);
      await store.expireDue(pointer);

      const row = await store.find(pointer);

      if (!row || row.observeAt?.getTime() !== pointer.due) return undefined;

      const job = await new ChatJobsRepository(tx).findById(
        row.chatId,
        row.ownerUserId,
        row.jobId,
      );

      if (!job) return undefined;

      if (!this.allowsSource(job)) {
        await store.stop(row, 'denied');

        return undefined;
      }

      return { row, job };
    });

    if (!candidate) return;

    const observed =
      candidate.job.state === 'running'
        ? await observeBashJob(this.machines, candidate.job)
        : { state: 'settled' as const };

    await this.acceptObservation(context, candidate, observed);
  }

  private async acceptObservation(
    context: ToolContext,
    { row: candidate, job }: { row: BashMonitor; job: ChatJob },
    observed: Awaited<ReturnType<typeof observeBashJob>>,
  ): Promise<void> {
    await context.ownerDb.run(async (tx) => {
      const store = new BashMonitorStore(tx);

      if (!this.allowsSource(job)) {
        await store.stop(candidate, 'denied');

        return;
      }

      const value =
        observed.state === 'running'
          ? observed.position
          : observed.state === 'settled'
            ? 'settled'
            : undefined;

      const observation = await store.record(candidate, value);

      if (!observation) return;

      const { row, createdBatch } = observation;

      if (row.observeAt !== null)
        await this.schedule(tx, row, 'observe', row.observeAt);

      if (createdBatch) await this.enqueueBatch(tx, row);
    });
  }

  /** Store only the pending reference and schedule its wake in this transaction. */
  async enqueueBatch(tx: Db, row: BashMonitor): Promise<void> {
    if (row.batchId === null || row.eligibleAt === null) return;

    await tx.insert(chatDeliveries).values({
      id: row.batchId,
      chatId: row.chatId,
      ownerUserId: row.ownerUserId,
      producer: 'monitor',
      senderRef: row.id,
      mode: 'notice',
      parts: [],
      settings: null,
    });
    await this.schedule(tx, row, 'deliver', row.eligibleAt);
  }

  async allowedBatches(
    tx: Db,
    scope: Pick<Key, 'chatId' | 'ownerUserId'>,
    now: Date,
    selection?: MonitorBatchSelection,
  ): Promise<Array<{ row: BashMonitor; job: ChatJob; item: ChatDelivery }>> {
    const store = new BashMonitorStore(tx);
    await store.expireDue(scope);

    const batches = await eligibleMonitorBatches(tx, scope, now, selection);

    const ids = batches.flatMap(({ batchId }) => batchId ?? []);

    if (!ids.length) return [];

    const pending = await this.pendingItems(tx, scope, ids);
    const jobs = new ChatJobsRepository(tx);

    const allowed: Array<{
      row: BashMonitor;
      job: ChatJob;
      item: ChatDelivery;
    }> = [];

    for (const row of batches) {
      const item = row.batchId === null ? undefined : pending.get(row.batchId);

      if (!item) continue;

      const job = await jobs.findById(row.chatId, row.ownerUserId, row.jobId);

      if (!job || !this.allowsSource(job)) {
        await store.stop(row, 'denied');
        continue;
      }

      allowed.push({ row, job, item });
    }

    return allowed;
  }

  private async pendingItems(
    tx: Db,
    scope: Pick<Key, 'chatId' | 'ownerUserId'>,
    ids: Array<string>,
  ) {
    const items = await tx
      .select()
      .from(chatDeliveries)
      .where(
        and(
          eq(chatDeliveries.chatId, scope.chatId),
          eq(chatDeliveries.ownerUserId, scope.ownerUserId),
          eq(chatDeliveries.producer, 'monitor'),
          eq(chatDeliveries.state, 'pending'),
          inArray(chatDeliveries.id, ids),
        ),
      );

    return new Map(items.map((item) => [item.id, item]));
  }

  readonly allowsSource = (job: ChatJob): boolean => {
    return allowsBashMonitorSource(this.context(job), job.seq);
  };

  readonly readExcerpt = (job: ChatJob, range: BashExcerptRange) => {
    return readBashExcerpt(
      this.machines,
      job,
      range,
      configuredCredentials(this.config.config),
    );
  };

  context(scope: Pick<Key, 'chatId' | 'ownerUserId'>): ToolContext {
    return {
      chatId: scope.chatId,
      userId: scope.ownerUserId,
      ownerDb: bindOwnerRunner(this.tenantDb, scope.ownerUserId),
      artifactReadable: this.config.config.tools.allowed.includes('read'),
      configuredCredentials: configuredCredentials(this.config.config),
      permissionPolicy: this.policy,
    };
  }

  async schedule(
    tx: Db,
    key: Key & { batchId?: string | null },
    kind: BashMonitorJob['kind'],
    due: Date,
  ): Promise<void> {
    const payload = {
      id: key.id,
      chatId: key.chatId,
      ownerUserId: key.ownerUserId,
      kind,
      due: due.getTime(),
    };

    await this.queue.enqueue(BASH_MONITOR_QUEUE, payload, {
      tx,
      startAfter: due,
      ...(kind === 'deliver' && DELIVERY_RETRY),
      singletonKey:
        kind === 'deliver' && key.batchId
          ? `${key.id}:${kind}:${key.batchId}:${payload.due}`
          : `${key.id}:${kind}:${payload.due}`,
    });
  }
}
