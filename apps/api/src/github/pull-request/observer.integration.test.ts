import { and, eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres, { type Sql } from 'postgres';

import { ChatsRepository } from '../../chats/chats-repository';
import { users } from '../../db/schema/auth';
import {
  chatDeliveries,
  githubPullRequestLeases,
  githubPullRequestObservations,
  monitors,
} from '../../db/schema';
import { TenantDbService } from '../../db/tenant-db.service';
import {
  githubPullRequestMonitorJobSchema,
  type GithubPullRequestMonitorJob,
} from '../../queue/generated/queue-protocol';
import type { MonitorScope } from '../../runs/monitor-source';
import { MonitorStore } from '../../runs/monitor-store';
import {
  pullRequestNode,
  type NodeOptions,
} from '../../testing/github-pull-request-api';
import { baselineCi } from './classify';
import { GithubPullRequestObserver } from './observer';
import {
  projectionSchema,
  toSnapshot,
  type ActivityItem,
  type PullRequestSnapshot,
} from './snapshot';
import {
  GithubMonitorStore,
  endGithubMonitors,
  inSystemLane,
  writeObservation,
} from './store';

const databaseUrl = process.env['TEST_DATABASE_URL'];

if (databaseUrl === undefined)
  throw new Error('Run this suite with pnpm --filter api test:integration.');

let client: Sql;
let tenantDb: TenantDbService;
let database: ReturnType<typeof drizzle>;
const owners: Array<string> = [];

beforeAll(() => {
  client = postgres(databaseUrl, { max: 3 });
  database = drizzle({ client });
  tenantDb = new TenantDbService(database);
});

afterAll(async () => {
  for (const id of owners)
    await tenantDb.runAs(id, (tx) => tx.delete(users).where(eq(users.id, id)));

  await client.end();
});

function snapshotOf(
  node: NodeOptions = {},
  items: ReadonlyArray<ActivityItem> = [],
): PullRequestSnapshot {
  return {
    ...toSnapshot(projectionSchema.parse(pullRequestNode(node)), {
      now: new Date(Date.now() - 1_200_000),
    }),
    items: [...items],
  };
}

function reviewAt(id: string, at: Date): ActivityItem {
  return {
    id,
    kind: 'review',
    author: `reviewer-${id}`,
    url: `https://github.com/usestead/stead/pull/7#${id}`,
    at: at.toISOString(),
  };
}

async function newOwner(): Promise<string> {
  const ownerUserId = crypto.randomUUID();

  await tenantDb.runAs(ownerUserId, (tx) =>
    tx.insert(users).values({ id: ownerUserId }),
  );
  owners.push(ownerUserId);

  return ownerUserId;
}

/** Arms a monitor of one pull request in each of `chats` Chats of one Owner. */
async function arm(
  options: { chats?: number; start?: PullRequestSnapshot } = {},
) {
  const ownerUserId = await newOwner();
  const credentialKey = `observer-${crypto.randomUUID()}`;
  const node = `PR_${crypto.randomUUID()}`;
  const start = options.start ?? snapshotOf();
  const jobs: Array<GithubPullRequestMonitorJob> = [];
  let allowed: (scope: MonitorScope) => boolean = () => true;

  const observer = new GithubPullRequestObserver(
    tenantDb,
    {
      enqueue: (_queue, payload) => {
        jobs.push(githubPullRequestMonitorJobSchema.parse(payload));

        return Promise.resolve(null);
      },
    },
    (scope) => allowed(scope),
  );

  const monitorIds = await tenantDb.runAs(ownerUserId, async (tx) => {
    const ids: Array<string> = [];

    for (let index = 0; index < (options.chats ?? 1); index++) {
      const chat = await new ChatsRepository(tx).create({
        ownerUserId,
        title: `chat ${index}`,
      });

      const result = await new GithubMonitorStore(tx).arm({
        scope: { chatId: chat.id, ownerUserId },
        credentialKey,
        snapshot: start,
        nodeId: node,
        seconds: 3600,
        ci: baselineCi(start),
      });

      if (result.state !== 'armed') throw new Error('arm failed');

      await observer.arrange(tx, result.monitor);
      ids.push(result.monitor.id);
    }

    return ids;
  });

  const load = async (id = monitorIds[0]) => {
    const [row] = await tenantDb.runAs(ownerUserId, (tx) =>
      new GithubMonitorStore(tx).byIds([id]),
    );

    return row;
  };

  return {
    ownerUserId,
    monitorIds,
    jobs,
    load,
    deny: (rule: (scope: MonitorScope) => boolean) => {
      allowed = rule;
    },
    /** Writes the shared snapshot as the poller would, after the arm. */
    publish: (snapshot: PullRequestSnapshot) =>
      database.transaction((tx) =>
        inSystemLane(tx, () =>
          writeObservation(tx, {
            credentialKey,
            prNodeId: node,
            url: snapshot.url,
            snapshot,
            observedAt: new Date(),
            nextPollAt: new Date(),
          }),
        ),
      ),
    /** Replaces the shared snapshot outright, as a late write of an older poll would. */
    replace: (snapshot: PullRequestSnapshot, observedAt: Date) =>
      database.transaction((tx) =>
        inSystemLane(tx, () =>
          tx
            .update(githubPullRequestObservations)
            .set({ snapshot, observedAt })
            .where(eq(githubPullRequestObservations.prNodeId, node)),
        ),
      ),
    fail: (reason: string, since: Date) =>
      database.transaction((tx) =>
        inSystemLane(tx, () =>
          tx
            .update(githubPullRequestObservations)
            .set({ failureReason: reason, failureSince: since })
            .where(eq(githubPullRequestObservations.prNodeId, node)),
        ),
      ),
    /** Runs the current observe job of a monitor. */
    observe: async (id = monitorIds[0]) => {
      const job = jobs.findLast(
        (entry) => entry.id === id && entry.kind === 'observe',
      );

      if (job === undefined) throw new Error('no observe job');
      await observer.observe(job);
    },
    pending: (chatId: string) =>
      tenantDb.runAs(ownerUserId, (tx) =>
        tx
          .select()
          .from(chatDeliveries)
          .where(
            and(
              eq(chatDeliveries.chatId, chatId),
              eq(chatDeliveries.state, 'pending'),
            ),
          ),
      ),
    lease: (id = monitorIds[0]) =>
      database.transaction((tx) =>
        inSystemLane(tx, () =>
          tx
            .select()
            .from(githubPullRequestLeases)
            .where(eq(githubPullRequestLeases.monitorId, id)),
        ),
      ),
  };
}

describe('GithubPullRequestObserver', () => {
  it('adds a new review to one batch, and the same snapshot adds nothing again', async () => {
    const armed = await arm();
    const review = reviewAt('r1', new Date(Date.now() + 1000));

    await armed.publish(snapshotOf({}, [review]));
    await armed.observe();

    const monitor = await armed.load();

    expect(monitor.pending).toEqual([{ kind: 'activity', item: review }]);
    expect(await armed.pending(monitor.chatId)).toHaveLength(1);
    expect(
      armed.jobs.filter(({ kind }) => kind === 'deliver').map(({ due }) => due),
    ).toEqual([monitor.eligibleAt?.getTime()]);

    await armed.observe();

    expect((await armed.load()).pending).toHaveLength(1);
  });

  it('keeps the state at start quiet, including a failing CI', async () => {
    const start = snapshotOf({
      rollup: {
        state: 'FAILURE',
        checkRuns: [{ state: 'FAILURE', count: 1 }],
      },
    });

    const armed = await arm({ start });

    await armed.publish(start);
    await armed.observe();

    const monitor = await armed.load();

    expect(monitor.pending).toEqual([]);
    expect(monitor.batchId).toBeNull();
  });

  it('ignores a snapshot that is not newer than the baseline', async () => {
    const armed = await arm();
    const { observedAt } = await armed.load();

    await armed.replace(
      snapshotOf({ mergeable: 'CONFLICTING' }),
      new Date((observedAt?.getTime() ?? 0) - 1000),
    );
    await armed.observe();

    expect((await armed.load()).pending).toEqual([]);
  });

  it('stops a monitor and withdraws its batch when read is rejected', async () => {
    const armed = await arm();

    await armed.publish(
      snapshotOf({}, [reviewAt('r1', new Date(Date.now() + 1000))]),
    );
    await armed.observe();
    armed.deny(() => false);
    await armed.publish(snapshotOf({ comments: 1 }));
    await armed.observe();

    const monitor = await armed.load();

    expect(monitor.state).toBe('denied');
    expect(await armed.pending(monitor.chatId)).toEqual([]);
    expect(await armed.lease()).toEqual([]);
  });

  it('marks a rate limit stale, then reports the gap with the next review', async () => {
    const armed = await arm();
    const since = new Date(Date.now() - 60_000);

    await armed.fail('rate_limit', since);
    await armed.observe();

    expect(await armed.load()).toMatchObject({
      state: 'stale',
      staleReason: 'rate_limit',
      staleSince: since,
    });

    const review = reviewAt('r1', new Date(Date.now() + 1000));

    await armed.publish(snapshotOf({}, [review]));
    await armed.observe();

    const monitor = await armed.load();

    expect(monitor.state).toBe('active');
    expect(monitor.pending.map(({ kind }) => kind)).toEqual([
      'gap',
      'activity',
    ]);
    expect(monitor.gapReason).toBe('rate_limit');
    expect(monitor.gapStart).toEqual(since);
  });

  it('recovers without a change silently and keeps the last gap', async () => {
    const armed = await arm();

    await armed.fail('transient', new Date(Date.now() - 60_000));
    await armed.observe();
    await armed.publish(snapshotOf());
    await armed.observe();

    const monitor = await armed.load();

    expect(monitor).toMatchObject({
      state: 'active',
      staleReason: null,
      batchId: null,
      gapReason: 'transient',
    });
    expect(monitor.pending).toEqual([]);
  });

  it('records lost access without a batch and keeps observing at the idle cadence', async () => {
    const armed = await arm();
    const since = new Date(Date.now() - 1000);

    await armed.fail('access', since);
    await armed.observe();

    const monitor = await armed.load();
    const next = armed.jobs.findLast(({ kind }) => kind === 'observe');

    expect(monitor).toMatchObject({
      state: 'stale',
      staleReason: 'access',
      accessLostAt: since,
      batchId: null,
    });
    expect((next?.due ?? 0) - Date.now()).toBeGreaterThan(100_000);
  });

  it('reports a merge, then settles and ends its lease', async () => {
    const armed = await arm();

    await armed.publish(snapshotOf({ state: 'MERGED' }));
    await armed.observe();

    const monitor = await armed.load();
    const observes = armed.jobs.filter(({ kind }) => kind === 'observe');

    expect(monitor.state).toBe('settled');
    expect(monitor.pending).toEqual([{ kind: 'closed', state: 'MERGED' }]);
    expect(await armed.pending(monitor.chatId)).toHaveLength(1);
    expect(await armed.lease()).toEqual([]);
    expect(observes).toHaveLength(1);
  });

  it('discloses one shared snapshot to each Chat only after that Chat is admitted', async () => {
    const armed = await arm({ chats: 2 });
    const [first, second] = armed.monitorIds;
    const blocked = (await armed.load(second)).chatId;

    armed.deny((scope) => scope.chatId !== blocked);
    await armed.publish(
      snapshotOf({}, [reviewAt('r1', new Date(Date.now() + 1000))]),
    );
    await armed.observe(first);
    await armed.observe(second);

    expect((await armed.load(first)).pending).toHaveLength(1);
    expect(await armed.load(second)).toMatchObject({
      state: 'denied',
      pending: [],
    });
    expect(await armed.pending(blocked)).toEqual([]);
  });

  it('hides a monitor and its pending notice from another Owner', async () => {
    const armed = await arm();

    await armed.publish(
      snapshotOf({}, [reviewAt('r1', new Date(Date.now() + 1000))]),
    );
    await armed.observe();

    const other = await newOwner();
    const { chatId } = await armed.load();

    const seen = await tenantDb.runAs(other, async (tx) => ({
      monitors: await new GithubMonitorStore(tx).byIds(armed.monitorIds),
      list: await new MonitorStore(tx, endGithubMonitors).list({
        chatId,
        ownerUserId: other,
      }),
      stopped: await new GithubMonitorStore(tx).stop(
        { id: armed.monitorIds[0], chatId, ownerUserId: other },
        'stopped',
      ),
      deliveries: await tx
        .select()
        .from(chatDeliveries)
        .where(eq(chatDeliveries.chatId, chatId)),
    }));

    expect(seen).toEqual({
      monitors: [],
      list: [],
      stopped: false,
      deliveries: [],
    });
    expect((await armed.load()).state).toBe('active');
  });

  it('returns no monitor detail and no pending notice without identity', async () => {
    const armed = await arm();

    await armed.publish(
      snapshotOf({}, [reviewAt('r1', new Date(Date.now() + 1000))]),
    );
    await armed.observe();

    const { batchId } = await armed.load();

    expect(batchId).not.toBeNull();

    const rows = await client.begin(async (sql) => {
      await sql`select set_config('app.current_user_id', '', true)`;

      return {
        details:
          await sql`select 1 from github_pull_request_monitors where monitor_id = ${armed.monitorIds[0]}`,
        deliveries:
          await sql`select 1 from chat_deliveries where id = ${batchId ?? ''}`,
      };
    });

    expect(rows.details).toHaveLength(0);
    expect(rows.deliveries).toHaveLength(0);
  });

  it('shares one list and the cap of 8 with Bash monitors', async () => {
    const armed = await arm();
    const { chatId, ownerUserId } = await armed.load();
    const scope = { chatId, ownerUserId };

    const result = await tenantDb.runAs(ownerUserId, async (tx) => {
      await tx.insert(monitors).values(
        Array.from({ length: 7 }, (_, index) => ({
          chatId,
          ownerUserId,
          sourceKind: 'bash' as const,
          source: `job://bash-${index + 1}`,
          sourceKey: crypto.randomUUID(),
          state: 'active' as const,
          expiresAt: new Date(Date.now() + 3_600_000),
        })),
      );

      const next = await new GithubMonitorStore(tx).arm({
        scope,
        credentialKey: 'installation',
        snapshot: snapshotOf(),
        nodeId: `PR_${crypto.randomUUID()}`,
        seconds: 600,
        ci: {},
      });

      return {
        state: next.state,
        listed: await new MonitorStore(tx, endGithubMonitors).list(scope),
      };
    });

    expect(result.state).toBe('limit');
    expect(
      result.listed.map(({ sourceKind }) => sourceKind).toSorted(),
    ).toEqual([
      ...Array.from({ length: 7 }, () => 'bash'),
      'github_pull_request',
    ]);
  });
});
