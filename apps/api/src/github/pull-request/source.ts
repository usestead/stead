import { Inject, Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { and, eq, inArray } from 'drizzle-orm';

import {
  chatDeliveries,
  type ChatDelivery,
  type Monitor,
} from '../../db/schema';
import {
  TenantDbService,
  bindOwnerRunner,
  type Db,
  type TenantRunner,
  type TenantTransactionExecutor,
} from '../../db/tenant-db.service';
import { configuredCredentials } from '../../instance-config/configured-credentials';
import {
  InstanceConfigService,
  type InstanceConfigReader,
} from '../../instance-config/instance-config.service';
import { QUEUE, type Queue } from '../../queue/queue';
import {
  MonitorRunService,
  type MonitorDelayReason,
} from '../../runs/monitor-run.service';
import type {
  AttachMonitor,
  MonitorBatch,
  MonitorBatchSelection,
  MonitorInspection,
  MonitorScope,
  MonitorSource,
} from '../../runs/monitor-source';
import { MonitorStore } from '../../runs/monitor-store';
import { TOOL_PERMISSION_POLICY } from '../../tools/permission-policy.module';
import type { CompiledPolicy } from '../../tools/permissions';
import type { ToolContext } from '../../tools/types';
import { createAddressAdmission } from '../../web/admission';
import { createApiFetch } from '../../web/api-fetch';
import { GITHUB_API_ORIGIN } from '../api/client';
import { allowsGithubMonitorSource } from './admission';
import { attachPullRequest } from './attach';
import { createPullRequestNoticeItem } from './notice';
import { GithubPullRequestObserver } from './observer';
import { GithubPullRequestPoller } from './poller';
import { GITHUB_MONITOR_QUEUE } from './queues';
import {
  GithubMonitorStore,
  SOURCE_KIND,
  endGithubMonitors,
  type GithubMonitor,
} from './store';
import {
  WorkerProfileService,
  type WorkerConcurrencyResolver,
} from '../../instance-config/worker-profile.service';

@Injectable()
export class GithubPullRequestSource implements MonitorSource {
  @Inject(TOOL_PERMISSION_POLICY)
  private readonly policy!: CompiledPolicy;

  @Inject(ModuleRef)
  private readonly moduleRef!: ModuleRef;

  private readonly poller: GithubPullRequestPoller;

  private readonly observer: GithubPullRequestObserver;

  private readonly tenantDb: TenantRunner;

  constructor(
    @Inject(QUEUE)
    private readonly queue: Pick<
      Queue,
      'enqueue' | 'ensureQueue' | 'consume' | 'schedule'
    >,
    @Inject(InstanceConfigService)
    private readonly config: InstanceConfigReader & {
      productUserAgent: string;
    },
    @Inject(WorkerProfileService)
    private readonly profile: WorkerConcurrencyResolver,
    @Inject('DB_DEV')
    database: TenantTransactionExecutor,
  ) {
    this.tenantDb = new TenantDbService(database);
    this.observer = new GithubPullRequestObserver(
      this.tenantDb,
      this.queue,
      (scope, url) => allowsGithubMonitorSource(this.context(scope), [url]),
    );
    this.poller = new GithubPullRequestPoller(database, this.queue, {
      token: () => this.config.config.github.token,
      // The poll is ownerless: the instance policy judges its addresses.
      openSession: () =>
        createApiFetch({
          origin: GITHUB_API_ORIGIN,
          userAgent: this.config.productUserAgent,
          admitAddress: createAddressAdmission({
            permissionPolicy: this.policy,
          }),
        }),
    });
  }

  readonly kind = SOURCE_KIND;

  claims(path: string): boolean {
    const url = URL.parse(path);

    return (
      url?.protocol === 'https:' &&
      url.hostname === 'github.com' &&
      url.pathname.split('/')[3] === 'pull'
    );
  }

  /** Registers the poll chain and the monitor jobs, when this process's worker profile runs Runs. */
  async start(): Promise<void> {
    const concurrency = this.profile.concurrencyFor('runs');

    if (concurrency === null) return;

    // Resolved here, not injected: the Run service depends on the registry
    // that holds this source.
    const runs = this.moduleRef.get(MonitorRunService, { strict: false });

    await this.poller.start(concurrency);
    await this.queue.ensureQueue(GITHUB_MONITOR_QUEUE);
    await this.queue.consume(
      GITHUB_MONITOR_QUEUE,
      (pointer) =>
        pointer.kind === 'observe'
          ? this.observer.observe(pointer)
          : runs.tryIdle(pointer, { monitorId: pointer.id, due: pointer.due }),
      { pollingIntervalSeconds: 0.5, concurrency: Math.min(concurrency, 16) },
    );
  }

  readonly attach: AttachMonitor = (context, input) =>
    attachPullRequest(context, input, {
      token: this.config.config.github.token,
      userAgent: this.config.productUserAgent,
      createFetch: createApiFetch,
      wake: async (tx, monitor) => {
        await this.observer.arrange(tx, monitor);
        await this.poller.wake(tx, monitor.credentialKey);
      },
    });

  /** The pending batches of the Chat whose canonical URL `read` still admits. */
  async batches(
    tx: Db,
    scope: MonitorScope,
    now: Date,
    selection?: MonitorBatchSelection,
  ): Promise<Array<MonitorBatch>> {
    const store = new GithubMonitorStore(tx);
    await store.expireDue(scope);

    const eligible = await new MonitorStore(
      tx,
      endGithubMonitors,
      SOURCE_KIND,
    ).eligible(scope, now, selection);

    const rows = await store.byIds(eligible.map(({ id }) => id));
    const items = await pendingItems(tx, scope, rows);
    const batches: Array<MonitorBatch> = [];

    for (const row of rows) {
      const item = row.batchId === null ? undefined : items.get(row.batchId);

      if (item === undefined) continue;

      if (!allowsGithubMonitorSource(this.context(row), [row.source])) {
        await store.stop(row, 'denied');
        continue;
      }

      batches.push(this.deliveryBatch(row, item));
    }

    return batches;
  }

  async inspect(
    tx: Db,
    monitors: ReadonlyArray<Monitor>,
    now: Date,
    delay: MonitorDelayReason | null,
  ): Promise<Array<MonitorInspection>> {
    const store = new GithubMonitorStore(tx);
    const rows = await store.byIds(monitors.map(({ id }) => id));
    const views: Array<MonitorInspection> = [];

    for (const row of rows) {
      if (row.state === 'denied') {
        views.push({ id: row.id, state: 'denied' });
      } else if (!allowsGithubMonitorSource(this.context(row), [row.source])) {
        await store.stop(row, 'denied');
        views.push({ id: row.id, state: 'denied' });
      } else {
        views.push(inspectMonitor({ ...row, state: row.state }, now, delay));
      }
    }

    return views;
  }

  async withdrawn(tx: Db, monitorId: string): Promise<void> {
    await new GithubMonitorStore(tx).clearPending(monitorId);
  }

  async end(
    tx: Db,
    ended: ReadonlyArray<Pick<Monitor, 'id' | 'sourceKind' | 'chatId'>>,
  ): Promise<void> {
    await endGithubMonitors(tx, ended);
  }

  private deliveryBatch(row: GithubMonitor, item: ChatDelivery): MonitorBatch {
    if (row.eligibleAt === null || row.observedAt === null)
      throw new Error('Pending pull request batch has no eligibility time');

    const { eligibleAt, observedAt } = row;

    return {
      monitorId: row.id,
      source: row.source,
      delivery: item,
      eligibleAt,
      revision: JSON.stringify([row.source, row.pending]),
      retry: async (tx, due) => {
        if (due < row.expiresAt)
          await this.observer.schedule(tx, row, 'deliver', due);
      },
      // The commit rechecks admission under the Chat lock before it publishes the item.
      prepare: (runId) =>
        Promise.resolve({
          item: createPullRequestNoticeItem({
            runId,
            monitorId: row.id,
            url: row.source,
            head: row.disclosed.head,
            observedAt,
            now: new Date(),
            changes: row.pending,
          }),
          advance: (tx) => new GithubMonitorStore(tx).advance(row.id),
        }),
    };
  }

  private context(scope: MonitorScope): ToolContext {
    return {
      chatId: scope.chatId,
      userId: scope.ownerUserId,
      ownerDb: bindOwnerRunner(this.tenantDb, scope.ownerUserId),
      artifactReadable: this.config.config.tools.allowed.includes('read'),
      configuredCredentials: configuredCredentials(this.config.config),
      permissionPolicy: this.policy,
    };
  }
}

function inspectMonitor(
  row: GithubMonitor & { state: Exclude<GithubMonitor['state'], 'denied'> },
  now: Date,
  delay: MonitorDelayReason | null,
): MonitorInspection {
  return {
    id: row.id,
    sourceKind: SOURCE_KIND,
    state: row.state,
    source: row.source,
    expiresAt: row.expiresAt,
    observedAt: row.observedAt,
    delayReason:
      row.eligibleAt === null
        ? null
        : row.eligibleAt > now
          ? 'batch_window'
          : delay,
    staleReason: row.staleReason,
    staleSince: row.staleSince,
    gapReason: row.gapReason,
    gapStart: row.gapStart,
    gapEnd: row.gapEnd,
  };
}

async function pendingItems(
  tx: Db,
  scope: MonitorScope,
  rows: ReadonlyArray<GithubMonitor>,
): Promise<Map<string, ChatDelivery>> {
  const ids = rows.flatMap(({ batchId }) => batchId ?? []);

  if (!ids.length) return new Map();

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
