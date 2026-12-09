import { and, desc, eq, isNotNull, or, sql } from 'drizzle-orm';
import {
  Inject,
  Injectable,
  NotFoundException,
  OnApplicationBootstrap,
} from '@nestjs/common';

import { ChatsRepository } from '../chats/chats-repository';
import {
  createMonitorNoticeItem,
  type MonitorStreamExcerpt,
} from '../chats/monitor-context-item';
import { type AuthoredContextItemPart } from '../chats/context-item';
import {
  type BashMonitor,
  type ChatJob,
  type ChatModelSelection,
  type ChatDelivery,
  type Run,
  messages,
  runEvents,
  runs,
} from '../db/schema';
import {
  TenantDbService,
  type Db,
  type TenantRunner,
} from '../db/tenant-db.service';
import {
  WorkerProfileService,
  type WorkerConcurrencyResolver,
} from '../instance-config/worker-profile.service';
import {
  BASH_MONITOR_QUEUE,
  BashMonitorObserver,
} from '../jobs/bash-monitor-observer.service';
import { BashMonitorStore } from '../jobs/bash-monitor-store';
import { ChatJobsRepository } from '../jobs/chat-jobs.repository';
import { formatJobLocator } from '../jobs/job-locator';
import { type BashMonitorJob } from '../queue/generated/queue-protocol';
import { QUEUE, type QueueConsumer } from '../queue/queue';
import {
  assignBatch,
  assignedBatches,
  completeBatch,
  type MonitorBatchScope,
} from './job-notices/monitor-batch-store';
import {
  debitMonitorWake,
  nextMonitorWakeAt,
} from './job-notices/monitor-wake-allowance';
import { JobNoticeRunService } from './job-notice-run.service';
import { RunsRepository } from './runs-repository';
import { isTerminalRunStatus } from './run-status';

type Trigger = {
  readonly chatId: string;
  readonly userId: string;
  readonly runId: string;
  readonly userMessage: { readonly id: string };
};

type MonitorCandidate = {
  readonly row: BashMonitor;
  readonly job: ChatJob;
  readonly reported: { stdout: number; stderr: number };
  readonly item: AuthoredContextItemPart;
};

const monitorDelayReasons = [
  'batch_window',
  'run_active',
  'awaiting_jobs',
  'awaiting_quota',
  'wake_limit',
  'run_unavailable',
] as const;

export { monitorDelayReasons };

type DelayReason = (typeof monitorDelayReasons)[number];

export type MonitorInspection =
  | { id: string; state: 'denied' }
  | {
      id: string;
      state: Exclude<BashMonitor['state'], 'denied'>;
      jobId: string;
      source: string;
      expiresAt: Date;
      observedAt: Date | null;
      delayReason: DelayReason | null;
      stdoutTruncated: boolean;
      stderrTruncated: boolean;
    };

@Injectable()
export class BashMonitorRunService implements OnApplicationBootstrap {
  @Inject(WorkerProfileService)
  private readonly profile!: WorkerConcurrencyResolver;

  constructor(
    @Inject(QUEUE)
    private readonly queue: QueueConsumer,
    @Inject(TenantDbService)
    private readonly tenantDb: TenantRunner,
    @Inject(BashMonitorObserver)
    private readonly observer: BashMonitorObserver,
    @Inject(JobNoticeRunService)
    private readonly hostRuns: Pick<
      JobNoticeRunService,
      'createHostRun' | 'resolveMonitorRunSettings' | 'dispatchHostRun'
    >,
  ) {}

  async pendingSources(tx: Db, scope: MonitorBatchScope) {
    const sources = await this.observer.allowedBatches(
      tx,
      scope,
      new Date(),
      true,
    );

    return new Map(
      sources.map(({ row, job }) => [
        row.batchId,
        { id: row.id, source: formatJobLocator(job.kind, job.seq) },
      ]),
    );
  }

  async inspect(scope: MonitorBatchScope): Promise<Array<MonitorInspection>> {
    return this.tenantDb.runAs(scope.ownerUserId, async (tx) => {
      const chat = await new ChatsRepository(tx).lock(
        scope.chatId,
        scope.ownerUserId,
      );

      if (!chat) throw new NotFoundException('Chat not found');

      const store = new BashMonitorStore(tx);
      await store.expireDue(scope);

      const rows = await store.list(scope);

      if (!rows.length) return [];

      const now = new Date();

      const latest = await new RunsRepository(tx).findLatestByChatId(
        scope.chatId,
        scope.ownerUserId,
      );

      const blocked = await nextMonitorWakeAt(tx, scope, now);
      const delay = monitorDelay(latest?.status, blocked > now);
      const jobs = new ChatJobsRepository(tx);
      const views: Array<MonitorInspection> = [];

      for (const row of rows) {
        const job = await jobs.findById(row.chatId, row.ownerUserId, row.jobId);

        if (!job) continue;

        if (row.state === 'denied' || !this.observer.allowsSource(job)) {
          if (row.state !== 'denied') await store.stop(row, 'denied');
          views.push({ id: row.id, state: 'denied' });
        } else {
          views.push(
            inspectMonitor({ ...row, state: row.state }, job, now, delay),
          );
        }
      }

      return views;
    });
  }

  async stop(scope: MonitorBatchScope, id: string): Promise<void> {
    const stopped = await this.tenantDb.runAs(scope.ownerUserId, (tx) =>
      new BashMonitorStore(tx).stop({ ...scope, id }, 'stopped'),
    );

    if (!stopped) throw new NotFoundException('Active monitor not found');
  }

  async onApplicationBootstrap(): Promise<void> {
    if (this.profile.concurrencyFor('runs') === null) return;

    await this.queue.ensureQueue(BASH_MONITOR_QUEUE);
    await this.queue.consume(
      BASH_MONITOR_QUEUE,
      (pointer) => this.handle(pointer),
      {
        pollingIntervalSeconds: 0.5,
        concurrency: 16,
      },
    );
  }

  async handle(pointer: BashMonitorJob): Promise<void> {
    switch (pointer.kind) {
      case 'expire':
        return this.observer.expire(pointer);
      case 'observe':
        return this.observer.observe(pointer);
      case 'deliver':
        return this.tryIdle(pointer);
    }
  }

  private async tryIdle(scope: BashMonitorJob): Promise<void> {
    await this.tenantDb.runAs(scope.ownerUserId, async (tx) => {
      const chats = new ChatsRepository(tx);
      const chat = await chats.lock(scope.chatId, scope.ownerUserId);

      if (!chat || chat.archivedAt !== null) return;

      const now = new Date();
      const monitored = await this.observer.allowedBatches(tx, scope, now);
      const source = monitored[0];

      if (!source) return;

      const latest = await new RunsRepository(tx).findLatestByChatId(
        scope.chatId,
        scope.ownerUserId,
      );

      if (latest?.status !== 'completed') {
        await this.retryIdle(tx, source.row, new Date(now.getTime() + 5000));

        return;
      }

      const allowance = await nextMonitorWakeAt(tx, scope, now);

      if (allowance > now) {
        await this.retryIdle(tx, source.row, allowance);

        return;
      }

      await this.startMonitoringRun(tx, chat.modelSelection, source.row, now);
    });
  }

  private async retryIdle(
    tx: Db,
    monitor: BashMonitor,
    next: Date,
  ): Promise<void> {
    if (next < monitor.expiresAt)
      await this.observer.schedule(tx, monitor, 'deliver', next);
  }

  private async startMonitoringRun(
    tx: Db,
    stored: ChatModelSelection | null,
    monitor: BashMonitor,
    now: Date,
  ): Promise<void> {
    if (monitor.batchId === null) return;

    const mode = await latestOwnerMode(tx, monitor);

    const resolved =
      mode === undefined
        ? undefined
        : this.hostRuns.resolveMonitorRunSettings(mode, stored, now);

    if (!resolved) {
      await this.retryIdle(tx, monitor, new Date(now.getTime() + 60_000));

      return;
    }

    const run = await this.hostRuns.createHostRun(
      tx,
      monitor,
      resolved,
      'owner',
    );

    await assignBatch(tx, monitor, {
      id: monitor.batchId,
      runId: run.runId,
      messageId: run.userMessage.id,
    });
    await debitMonitorWake(tx, monitor, now);
    await this.hostRuns.dispatchHostRun(tx, run);
  }

  async hasEligible(tx: Db, scope: MonitorBatchScope): Promise<boolean> {
    const chat = await new ChatsRepository(tx).lock(
      scope.chatId,
      scope.ownerUserId,
    );

    return (
      !!chat &&
      chat.archivedAt === null &&
      (await this.observer.allowedBatches(tx, scope, new Date())).length > 0
    );
  }

  readonly boundaryItems = async (
    tx: Db,
    scope: MonitorBatchScope,
    only: boolean,
  ): Promise<Array<ChatDelivery>> => {
    const now = new Date();
    const source = await this.observer.allowedBatches(tx, scope, now);

    if (
      !source.length ||
      (only && (await nextMonitorWakeAt(tx, scope, now)) > now)
    )
      return [];

    if (only) await debitMonitorWake(tx, scope, now);

    return source.map(({ item }) => item);
  };

  async isMonitorTrigger(trigger: Trigger): Promise<boolean> {
    return this.tenantDb.runAs(
      trigger.userId,
      async (tx) =>
        (
          await assignedBatches(tx, ownerOf(trigger), {
            runId: trigger.runId,
            messageId: trigger.userMessage.id,
          })
        ).length > 0,
    );
  }

  /** Reads happen without the Chat lock and are still only candidate data. */
  async prepare(trigger: Trigger): Promise<Array<MonitorCandidate>> {
    const scope = ownerOf(trigger);

    const rows = await this.tenantDb.runAs(trigger.userId, async (tx) => {
      const chat = await new ChatsRepository(tx).lock(
        scope.chatId,
        scope.ownerUserId,
      );

      return !chat || chat.archivedAt !== null
        ? []
        : this.observer.allowedBatches(tx, scope, new Date());
    });

    return Promise.all(
      rows.map((source: { row: BashMonitor; job: ChatJob }) =>
        this.prepareBatch(trigger, source.row, source.job),
      ),
    );
  }

  private async prepareBatch(
    trigger: Trigger,
    row: BashMonitor,
    job: ChatJob,
  ): Promise<MonitorCandidate> {
    const locator = formatJobLocator(job.kind, job.seq);
    const reported = { stdout: row.stdoutReported, stderr: row.stderrReported };

    const streams = (
      await Promise.all([
        this.prepareStream(job, row, {
          stream: 'stdout',
          locator,
          start: reported.stdout,
        }),
        this.prepareStream(job, row, {
          stream: 'stderr',
          locator,
          start: reported.stderr,
        }),
      ])
    ).filter((entry) => entry !== undefined);

    for (const { stream, end } of streams) reported[stream] = end;

    return {
      row,
      job,
      reported,
      item: createMonitorNoticeItem({
        runId: trigger.runId,
        id: row.id,
        locator,
        streams,
      }),
    };
  }

  private async prepareStream(
    job: ChatJob,
    row: BashMonitor,
    {
      stream,
      locator,
      start,
    }: { stream: 'stdout' | 'stderr'; locator: string; start: number },
  ): Promise<
    (MonitorStreamExcerpt & { stream: 'stdout' | 'stderr' }) | undefined
  > {
    const end = stream === 'stdout' ? row.stdoutObserved : row.stderrObserved;

    const truncated =
      stream === 'stdout' ? row.stdoutTruncated : row.stderrTruncated;

    if (end === start) return undefined;

    const excerpt = await this.observer.readExcerpt(job, {
      stream,
      start,
      end,
    });

    if (excerpt.reportedThrough === start && !excerpt.omitted && !truncated)
      return undefined;

    return {
      ...excerpt,
      stream,
      locator: `${locator}/${stream}`,
      start,
      end: excerpt.reportedThrough,
      truncated,
    };
  }

  async commit(
    tx: Db,
    trigger: Trigger,
    prepared: ReadonlyArray<MonitorCandidate>,
  ): Promise<Array<AuthoredContextItemPart>> {
    if (prepared.length === 0) return [];

    const scope = ownerOf(trigger);

    const chat = await new ChatsRepository(tx).lock(
      scope.chatId,
      scope.ownerUserId,
    );

    if (!chat || chat.archivedAt !== null) return [];

    const rows = await this.observer.allowedBatches(tx, scope, new Date());

    const published: Array<AuthoredContextItemPart> = [];

    for (const candidate of prepared) {
      const current = rows.find(({ row }) => row.id === candidate.row.id);

      if (!current?.row.batchId) continue;

      if (!sameBatch(candidate, current.row, current.job)) {
        const now = new Date();
        const next = await nextMonitorWakeAt(tx, scope, now);
        await this.retryIdle(
          tx,
          current.row,
          new Date(Math.max(next.getTime(), now.getTime() + 1000)),
        );
        continue;
      }

      if (
        await completeBatch(tx, current.row, candidate.reported, {
          runId: trigger.runId,
          messageId: trigger.userMessage.id,
        })
      )
        published.push(candidate.item);
    }

    return published;
  }
}

function inspectMonitor(
  row: BashMonitor & { state: Exclude<BashMonitor['state'], 'denied'> },
  job: ChatJob,
  now: Date,
  delay: DelayReason | null,
): MonitorInspection {
  return {
    id: row.id,
    state: row.state,
    jobId: job.id,
    source: formatJobLocator(job.kind, job.seq),
    expiresAt: row.expiresAt,
    observedAt: row.observedAt,
    delayReason:
      row.eligibleAt === null
        ? null
        : row.eligibleAt > now
          ? 'batch_window'
          : delay,
    stdoutTruncated: row.stdoutTruncated,
    stderrTruncated: row.stderrTruncated,
  };
}

function monitorDelay(
  status: Run['status'] | undefined,
  blocked: boolean,
): DelayReason | null {
  switch (status) {
    case 'awaiting_jobs':
      return 'awaiting_jobs';
    case 'awaiting_quota':
      return 'awaiting_quota';
    case 'completed':
      return blocked ? 'wake_limit' : null;
    default:
      return status === undefined || isTerminalRunStatus(status)
        ? 'run_unavailable'
        : 'run_active';
  }
}

function sameBatch(
  candidate: MonitorCandidate,
  row: BashMonitor,
  job: ChatJob,
): boolean {
  const before = candidate.row;

  return (
    before.batchId === row.batchId &&
    before.stdoutReported === row.stdoutReported &&
    before.stderrReported === row.stderrReported &&
    before.stdoutObserved === row.stdoutObserved &&
    before.stderrObserved === row.stderrObserved &&
    candidate.job.daemonInstanceId === job.daemonInstanceId &&
    candidate.job.daemonJobId === job.daemonJobId
  );
}

async function latestOwnerMode(
  tx: Db,
  { chatId, ownerUserId }: MonitorBatchScope,
) {
  const [selected] = await tx
    .select({ mode: runs.permissionMode })
    .from(runs)
    .leftJoin(
      runEvents,
      and(eq(runEvents.runId, runs.id), eq(runEvents.eventType, 'run.created')),
    )
    .leftJoin(
      messages,
      and(
        eq(messages.chatId, chatId),
        sql`${messages.id}::text = ${runEvents.payload}->>'messageId'`,
      ),
    )
    .where(
      and(
        eq(runs.chatId, chatId),
        eq(runs.userId, ownerUserId),
        eq(runs.origin, 'owner'),
        or(
          eq(messages.senderUserId, ownerUserId),
          isNotNull(runs.followUpAction),
        ),
      ),
    )
    .orderBy(desc(runs.createdAt), desc(runs.id))
    .limit(1);

  return selected?.mode;
}

function ownerOf(trigger: Trigger): MonitorBatchScope {
  return { chatId: trigger.chatId, ownerUserId: trigger.userId };
}
