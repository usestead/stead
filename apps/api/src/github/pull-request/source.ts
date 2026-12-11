import { Inject, Injectable } from '@nestjs/common';

import type { Monitor } from '../../db/schema';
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
import type { MonitorDelayReason } from '../../runs/monitor-run.service';
import type {
  AttachMonitor,
  MonitorBatch,
  MonitorInspection,
  MonitorScope,
  MonitorSource,
} from '../../runs/monitor-source';
import { TOOL_PERMISSION_POLICY } from '../../tools/permission-policy.module';
import type { CompiledPolicy } from '../../tools/permissions';
import type { ToolContext } from '../../tools/types';
import { createAddressAdmission } from '../../web/admission';
import { createApiFetch } from '../../web/api-fetch';
import { GITHUB_API_ORIGIN } from '../api/client';
import { allowsGithubMonitorSource } from './admission';
import { attachPullRequest } from './attach';
import { GithubPullRequestPoller } from './poller';
import { GithubMonitorStore, SOURCE_KIND, type GithubMonitor } from './store';
import {
  WorkerProfileService,
  type WorkerConcurrencyResolver,
} from '../../instance-config/worker-profile.service';

@Injectable()
export class GithubPullRequestSource implements MonitorSource {
  @Inject(TOOL_PERMISSION_POLICY)
  private readonly policy!: CompiledPolicy;

  private readonly poller: GithubPullRequestPoller;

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

  /** Registers the poll chain for this process, when its worker profile runs Runs. */
  async start(): Promise<void> {
    const concurrency = this.profile.concurrencyFor('runs');

    if (concurrency === null) return;

    await this.poller.start(concurrency);
  }

  readonly attach: AttachMonitor = (context, input) =>
    attachPullRequest(context, input, {
      token: this.config.config.github.token,
      userAgent: this.config.productUserAgent,
      createFetch: createApiFetch,
      wake: (tx, key) => this.poller.wake(tx, key),
    });

  /** Bash disclosure of a pull request batch arrives with the observer. */
  batches(): Promise<Array<MonitorBatch>> {
    return Promise.resolve([]);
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
    await new GithubMonitorStore(tx).end(ended);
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
