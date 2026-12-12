import { MessagesRepository } from '../../chats/messages-repository';
import type { GithubPullRequestMonitorJob } from '../../queue/generated/queue-protocol';
import type { Queue } from '../../queue/queue';
import type { Db, TenantRunner } from '../../db/tenant-db.service';
import type { MonitorScope } from '../../runs/monitor-source';
import { RunsRepository } from '../../runs/runs-repository';
import { classify, type Change } from './classify';
import { createPullRequestAccessItem } from './notice';
import { cadenceMs } from './poller';
import { GITHUB_MONITOR_QUEUE } from './queues';
import { GithubMonitorStore, type GithubMonitor } from './store';

type MonitorKey = MonitorScope & { readonly id: string };

type Observation = NonNullable<
  Awaited<ReturnType<GithubMonitorStore['observation']>>
>;

type Plan = Parameters<GithubMonitorStore['record']>[1] & {
  readonly settles: boolean;
  readonly observeInMs: number;
};

/** The first observe job of a new monitor runs after the poll that its arm wakes. */
const FIRST_OBSERVE_MS = 15_000;

/** Lost access keeps the idle cadence of 300 s, so the monitor observes at half of it. */
const ACCESS_OBSERVE_MS = 150_000;

/** The last comparison runs this long before expiry, so a change recorded late in the life still counts. */
const FINAL_OBSERVE_LEAD_MS = 1000;

/** A settled monitor still observes while it owes access items. */
const OBSERVED_STATES: ReadonlyArray<GithubMonitor['state']> = [
  'active',
  'stale',
  'settled',
];

/**
 * The fan-out side of design D4: each monitor compares the shared snapshot of
 * its pull request with what it last disclosed, under its Owner's scope.
 */
export class GithubPullRequestObserver {
  constructor(
    private readonly tenantDb: TenantRunner,
    private readonly queue: Pick<Queue, 'enqueue'>,
    /** Current `read` admission of the canonical URL, in the monitor's Chat. */
    private readonly allows: (scope: MonitorScope, url: string) => boolean,
  ) {}

  /**
   * Schedules the first observation of a monitor in its arming transaction. A
   * monitor armed again keeps its schedule, so re-arming cannot postpone it.
   */
  async arrange(tx: Db, monitor: GithubMonitor): Promise<void> {
    if (monitor.observeAt !== null) return;

    await this.scheduleObserve(
      tx,
      monitor,
      new Date(Date.now() + FIRST_OBSERVE_MS),
    );
  }

  async observe(pointer: GithubPullRequestMonitorJob): Promise<void> {
    await this.tenantDb.runAs(pointer.ownerUserId, async (tx) => {
      const store = new GithubMonitorStore(tx);

      if (!(await store.expireDue(pointer))) return;

      const [monitor] = await store.byIds([pointer.id]);

      if (monitor === undefined || monitor.observeAt?.getTime() !== pointer.due)
        return;

      if (!OBSERVED_STATES.includes(monitor.state)) return;

      const observation = await store.observation(monitor);

      // Design D7: every observe job, a settled one included, is admitted first.
      if (!this.allows(monitor, currentUrl(monitor, observation))) {
        await store.stop(monitor, 'denied');

        return;
      }

      if (monitor.state === 'settled')
        return this.reportDeferredAccess(tx, monitor);

      const now = new Date();
      const plan = planObservation(monitor, observation, now);

      const observeAt = nextObserveAt(monitor, now, plan.observeInMs);

      const opened = await store.record(monitor, {
        ...plan,
        common: { ...plan.common, observeAt: plan.settles ? null : observeAt },
      });

      if (opened !== undefined)
        await this.schedule(tx, monitor, 'deliver', opened.eligibleAt);

      const deferred = await reportAccess(tx, monitor, {
        lostAt:
          plan.detail.accessLostAt === undefined
            ? monitor.accessLostAt
            : plan.detail.accessLostAt,
        // A good observation, now or in an earlier run deferred by a live
        // Run, left the monitor active: access returned.
        restored: (plan.common.state ?? monitor.state) === 'active',
        now,
      });

      if (plan.settles) {
        await store.settle(monitor);

        // A settled monitor observes nothing, but its access items still wait
        // for the live Run to end (context-injection delta).
        if (deferred) await this.scheduleObserve(tx, monitor, observeAt);
      } else if (observeAt > now)
        await this.schedule(tx, monitor, 'observe', observeAt);
    });
  }

  /** Stores the access items a live Run deferred before the monitor settled. */
  private async reportDeferredAccess(
    tx: Db,
    monitor: GithubMonitor,
  ): Promise<void> {
    const now = new Date();

    const deferred = await reportAccess(tx, monitor, {
      lostAt: monitor.accessLostAt,
      // Settling read the pull request; it restored access unless it left the
      // monitor stale (a partial read).
      restored: monitor.staleReason === null,
      now,
    });

    const observeAt = nextObserveAt(
      monitor,
      now,
      cadenceMs(monitor.disclosed, now) / 2,
    );

    if (deferred && observeAt > now)
      await this.scheduleObserve(tx, monitor, observeAt);
  }

  async schedule(
    tx: Db,
    key: MonitorKey,
    kind: GithubPullRequestMonitorJob['kind'],
    due: Date,
  ): Promise<void> {
    await this.queue.enqueue(
      GITHUB_MONITOR_QUEUE,
      {
        id: key.id,
        chatId: key.chatId,
        ownerUserId: key.ownerUserId,
        kind,
        due: due.getTime(),
      },
      {
        tx,
        startAfter: due,
        singletonKey: `${key.id}:${kind}:${due.getTime()}`,
      },
    );
  }

  private async scheduleObserve(
    tx: Db,
    monitor: GithubMonitor,
    due: Date,
  ): Promise<void> {
    await new GithubMonitorStore(tx).record(monitor, {
      common: { observeAt: due },
      detail: {},
      wakes: false,
      now: due,
    });
    await this.schedule(tx, monitor, 'observe', due);
  }
}

/**
 * The canonical URL to judge: the shared row's URL once it was observed after
 * this monitor's baseline, and the monitor's admitted source before that,
 * because a row created before a rename keeps the old URL until its next poll.
 */
function currentUrl(
  monitor: GithubMonitor,
  observation: Observation | undefined,
): string {
  return observation !== undefined &&
    (monitor.observedAt === null ||
      observation.observedAt.getTime() > monitor.observedAt.getTime())
    ? observation.url
    : monitor.source;
}

/**
 * Stores a lost and then a restored access item, each alone in a host
 * carrier, once per change. The monitor keeps `accessLostAt` until the
 * restored item is stored, so a loss and return during a live Run are both
 * stored after the Run ends (context-injection delta). Returns whether a
 * live Run deferred them.
 */
async function reportAccess(
  tx: Db,
  monitor: GithubMonitor,
  {
    lostAt,
    restored,
    now,
  }: { lostAt: Date | null; restored: boolean; now: Date },
): Promise<boolean> {
  if (lostAt === null) return false;

  const runs = new RunsRepository(tx);
  const scope = [monitor.chatId, monitor.ownerUserId] as const;

  if ((await runs.findActiveByChatId(...scope)) !== undefined) return true;

  const latest = await runs.findLatestByChatId(...scope);

  if (latest === undefined) return false;

  const store = new GithubMonitorStore(tx);

  const carry = (access: 'lost' | 'restored', since: Date) =>
    new MessagesRepository(tx).create({
      chatId: monitor.chatId,
      role: 'user',
      senderUserId: null,
      parts: [
        createPullRequestAccessItem({
          runId: latest.id,
          monitorId: monitor.id,
          url: monitor.source,
          access,
          since,
        }),
      ],
    });

  if ((await store.lastAccess(monitor)) !== 'lost') await carry('lost', lostAt);

  if (!restored) return false;

  await carry('restored', now);
  await store.clearAccessLost(monitor.id);

  return false;
}

/** The next comparison, with a last one just before expiry. */
function nextObserveAt(
  monitor: GithubMonitor,
  now: Date,
  observeInMs: number,
): Date {
  return new Date(
    Math.min(
      now.getTime() + observeInMs,
      monitor.expiresAt.getTime() - FINAL_OBSERVE_LEAD_MS,
    ),
  );
}

function quietPlan(
  now: Date,
  observeInMs: number,
  common: Plan['common'] = {},
): Plan {
  return { common, detail: {}, wakes: false, now, settles: false, observeInMs };
}

/** What one observe run writes, and when it runs next (design D4 and D5). */
export function planObservation(
  monitor: GithubMonitor,
  observation: Observation | undefined,
  now: Date,
): Plan {
  if (observation === undefined)
    return quietPlan(now, cadenceMs(monitor.disclosed, now) / 2);

  const { failureReason, failureSince, snapshot } = observation;

  if (failureReason !== null && failureReason !== 'partial') {
    // Stale from the last good observation (the spec's stale time).
    const staleSince = observation.observedAt;
    const access = failureReason === 'access';

    return {
      ...quietPlan(
        now,
        access ? ACCESS_OBSERVE_MS : cadenceMs(snapshot, now) / 2,
        { state: 'stale', staleReason: failureReason, staleSince },
      ),
      detail:
        access && monitor.accessLostAt === null
          ? { accessLostAt: failureSince ?? now }
          : {},
    };
  }

  // The baseline guard: a snapshot from before this monitor compared is old.
  if (
    monitor.observedAt !== null &&
    observation.observedAt.getTime() <= monitor.observedAt.getTime()
  )
    return quietPlan(now, cadenceMs(snapshot, now) / 2);

  return changePlan(monitor, observation, now);
}

/**
 * Compares a newer snapshot with what the monitor disclosed and adds its
 * changes to the batch. A partial read keeps the last snapshot, so it can be
 * compared, but only a successful poll ends a stale state and its gap.
 */
function changePlan(
  monitor: GithubMonitor,
  { snapshot, observedAt, url, failureReason }: Observation,
  now: Date,
): Plan {
  const { disclosed, ci, seen, baselineAt } = monitor;
  const result = classify({ disclosed, ci, seen, baselineAt }, snapshot);

  const recovered = failureReason === null;
  const gap = recovered ? recoveredGap(monitor, observedAt) : undefined;
  const reported = result.changes.length > 0 || monitor.batchId !== null;

  const pending: Array<Change> = [
    ...monitor.pending,
    ...(gap !== undefined && reported ? [gap] : []),
    ...result.changes,
  ];

  return {
    common:
      recovered || monitor.state !== 'stale'
        ? {
            state: 'active',
            staleReason: null,
            staleSince: null,
            observedAt,
            source: url,
          }
        : { observedAt, source: url },
    detail: {
      disclosed: result.disclosed,
      ci: result.ci,
      seenItemIds: result.seen,
      pending,
      ...gapFields(gap),
    },
    wakes: result.changes.length > 0,
    now,
    settles: snapshot.state !== 'OPEN',
    observeInMs: cadenceMs(snapshot, now) / 2,
  };
}

function gapFields(gap: Extract<Change, { kind: 'gap' }> | undefined) {
  return gap === undefined
    ? {}
    : {
        gapReason: gap.reason,
        gapStart: new Date(gap.start),
        gapEnd: new Date(gap.end),
      };
}

/** A stale monitor that observes again has a gap from its stale time to this observation. */
function recoveredGap(
  monitor: GithubMonitor,
  end: Date,
): Extract<Change, { kind: 'gap' }> | undefined {
  if (
    monitor.state !== 'stale' ||
    monitor.staleReason === null ||
    monitor.staleSince === null
  )
    return undefined;

  return {
    kind: 'gap',
    reason: monitor.staleReason,
    start: monitor.staleSince.toISOString(),
    end: end.toISOString(),
  };
}
