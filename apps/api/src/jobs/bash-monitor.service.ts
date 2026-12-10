import {
  Inject,
  Injectable,
  NotFoundException,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { ChatsRepository } from '../chats/chats-repository';
import type { BashMonitor, ChatJob } from '../db/schema';
import { TenantDbService, type TenantRunner } from '../db/tenant-db.service';
import {
  WorkerProfileService,
  type WorkerConcurrencyResolver,
} from '../instance-config/worker-profile.service';
import type { BashMonitorJob } from '../queue/generated/queue-protocol';
import { QUEUE, type QueueConsumer } from '../queue/queue';
import {
  MonitorRunService,
  type MonitorDelayReason,
} from '../runs/monitor-run.service';
import type { MonitorScope } from '../runs/monitor-source';
import {
  BashMonitorObserver,
  BASH_MONITOR_QUEUE,
} from './bash-monitor-observer.service';
import { BashMonitorStore } from './bash-registry/bash-monitor-store';
import { ChatJobsRepository } from './chat-jobs.repository';
import { formatJobLocator } from './job-locator';

@Injectable()
export class BashMonitorService implements OnApplicationBootstrap {
  @Inject(WorkerProfileService)
  private readonly profile!: WorkerConcurrencyResolver;

  constructor(
    @Inject(QUEUE)
    private readonly queue: QueueConsumer,
    @Inject(TenantDbService)
    private readonly tenantDb: TenantRunner,
    @Inject(BashMonitorObserver)
    private readonly observer: Pick<
      BashMonitorObserver,
      'allowsSource' | 'observe' | 'expire'
    >,
    @Inject(MonitorRunService)
    private readonly runs: Pick<
      MonitorRunService,
      'tryIdle' | 'inspectionDelay'
    >,
  ) {}

  async inspect(scope: MonitorScope): Promise<Array<MonitorInspection>> {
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

      const delay = rows.some(
        ({ eligibleAt }) => eligibleAt !== null && eligibleAt <= now,
      )
        ? await this.runs.inspectionDelay(tx, chat, now)
        : null;

      const bindings = await new ChatJobsRepository(tx).listBackgroundBindings(
        scope,
        rows.map(({ jobId }) => jobId),
      );

      const jobs = new Map(bindings.map((job) => [job.id, job]));
      const views: Array<MonitorInspection> = [];

      for (const row of rows) {
        const job = jobs.get(row.jobId);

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

  async stop(scope: MonitorScope, id: string): Promise<void> {
    const stopped = await this.tenantDb.runAs(scope.ownerUserId, (tx) =>
      new BashMonitorStore(tx).stop({ ...scope, id }, 'stopped'),
    );

    if (!stopped) throw new NotFoundException('Active monitor not found');
  }

  async onApplicationBootstrap(): Promise<void> {
    const concurrency = this.profile.concurrencyFor('runs');

    if (concurrency === null) return;

    await this.queue.ensureQueue(BASH_MONITOR_QUEUE);
    await this.queue.consume(
      BASH_MONITOR_QUEUE,
      (pointer) => this.handle(pointer),
      {
        pollingIntervalSeconds: 0.5,
        concurrency: Math.min(concurrency, 16),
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
        return this.runs.tryIdle(pointer, {
          monitorId: pointer.id,
          due: pointer.due,
        });
    }
  }
}

export type MonitorInspection =
  | { id: string; state: 'denied' }
  | {
      id: string;
      state: Exclude<BashMonitor['state'], 'denied'>;
      jobId: string;
      source: string;
      expiresAt: Date;
      observedAt: Date | null;
      delayReason: MonitorDelayReason | null;
      stdoutTruncated: boolean;
      stderrTruncated: boolean;
    };

function inspectMonitor(
  row: BashMonitor & { state: Exclude<BashMonitor['state'], 'denied'> },
  job: ChatJob,
  now: Date,
  delay: MonitorDelayReason | null,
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
