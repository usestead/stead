import { Test } from '@nestjs/testing';
import { and, eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres, { type Sql } from 'postgres';

import {
  ChatsRepository,
  MessagesRepository,
} from '../../chats/chats-repository';
import { isCarrierOnlyHostMessage } from '../../chats/message-eligibility';
import { RunsRepository } from '../../runs/runs-repository';
import { users } from '../../db/schema/auth';
import {
  chatDeliveries,
  githubPullRequestLeases,
  githubPullRequestObservations,
  monitors,
  runs,
} from '../../db/schema';
import { TenantDbService } from '../../db/tenant-db.service';
import { BUILT_IN_DEFAULTS } from '../../instance-config/stead-config-defaults';
import { InstanceConfigService } from '../../instance-config/instance-config.service';
import { WorkerProfileService } from '../../instance-config/worker-profile.service';
import { QUEUE, type Queue } from '../../queue/queue';
import {
  githubPullRequestMonitorJobSchema,
  type GithubPullRequestMonitorJob,
} from '../../queue/generated/queue-protocol';
import { MonitorRunService } from '../../runs/monitor-run.service';
import type { MonitorScope } from '../../runs/monitor-source';
import { MonitorStore } from '../../runs/monitor-store';
import {
  pullRequestNode,
  type NodeOptions,
} from '../../testing/github-pull-request-api';
import { startMigratedPostgres } from '../../testing/migrated-postgres';
import { TOOL_PERMISSION_POLICY } from '../../tools/permission-policy.module';
import { compileToolPermissionMap } from '../../tools/permissions';
import { baselineCi } from './classify';
import { createPullRequestAccessItem } from './notice';
import { GithubPullRequestObserver } from './observer';
import { GITHUB_MONITOR_QUEUE } from './queues';
import { GithubPullRequestSource } from './source';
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

let postgresContainer: Awaited<ReturnType<typeof startMigratedPostgres>>;
let client: Sql;
let tenantDb: TenantDbService;
let database: ReturnType<typeof drizzle>;
const owners: Array<string> = [];

beforeAll(async () => {
  postgresContainer = await startMigratedPostgres();
  client = postgres(postgresContainer.url, { max: 3 });
  database = drizzle({ client });
  tenantDb = new TenantDbService(database);
}, 300_000);

afterAll(async () => {
  for (const id of owners)
    await tenantDb.runAs(id, (tx) => tx.delete(users).where(eq(users.id, id)));

  await client.end();
  await postgresContainer.stop();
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

/** The Run ids and delivery ids of the first Chat. */
async function queued(armed: {
  ownerUserId: string;
  turns: Array<{ chatId: string }>;
}) {
  const { chatId } = armed.turns[0];

  return tenantDb.runAs(armed.ownerUserId, async (tx) => ({
    runs: (
      await tx.select({ id: runs.id }).from(runs).where(eq(runs.chatId, chatId))
    ).map(({ id }) => id),
    deliveries: (
      await tx
        .select({ id: chatDeliveries.id })
        .from(chatDeliveries)
        .where(eq(chatDeliveries.chatId, chatId))
    ).map(({ id }) => id),
  }));
}

/** Arms a monitor of one pull request in each of `chats` Chats of one Owner. */
async function arm(
  options: {
    chats?: number;
    start?: PullRequestSnapshot;
    seconds?: number;
    readAt?: Date;
  } = {},
) {
  const ownerUserId = await newOwner();
  const credentialKey = `observer-${crypto.randomUUID()}`;
  const node = `PR_${crypto.randomUUID()}`;
  const start = options.start ?? snapshotOf();
  const jobs: Array<GithubPullRequestMonitorJob> = [];
  const jobOptions: Array<unknown> = [];
  const turns: Array<{ chatId: string; seq: number; runId: string }> = [];
  let allowed: (scope: MonitorScope, url: string) => boolean = () => true;

  const observer = new GithubPullRequestObserver(
    tenantDb,
    {
      enqueue: (_queue, payload, options) => {
        jobs.push(githubPullRequestMonitorJobSchema.parse(payload));
        jobOptions.push(options);

        return Promise.resolve(null);
      },
    },
    (scope, url) => allowed(scope, url),
  );

  const monitorIds = await tenantDb.runAs(ownerUserId, async (tx) => {
    const ids: Array<string> = [];

    for (let index = 0; index < (options.chats ?? 1); index++) {
      const chat = await new ChatsRepository(tx).create({
        ownerUserId,
        title: `chat ${index}`,
      });

      // The turn whose Run armed the monitor; it is live until a test ends it.
      const message = await new MessagesRepository(tx).create({
        chatId: chat.id,
        role: 'user',
        senderUserId: ownerUserId,
        parts: [{ type: 'text', text: 'watch the pull request' }],
      });

      turns.push({
        chatId: chat.id,
        seq: message.seq,
        runId: (
          await new RunsRepository(tx).create({
            chatId: chat.id,
            messageId: message.id,
            userId: ownerUserId,
            modelId: 'observer-model',
          })
        ).id,
      });

      const result = await new GithubMonitorStore(tx).arm({
        scope: { chatId: chat.id, ownerUserId },
        credentialKey,
        snapshot: start,
        nodeId: node,
        seconds: options.seconds ?? 3600,
        readAt: options.readAt ?? new Date(),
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

  /** Arms the same pull request again in the Chat of the first monitor. */
  const rearm = async () => {
    const { chatId } = await load();

    await tenantDb.runAs(ownerUserId, async (tx) => {
      const result = await new GithubMonitorStore(tx).arm({
        scope: { chatId, ownerUserId },
        credentialKey,
        snapshot: start,
        nodeId: node,
        seconds: 3600,
        readAt: new Date(),
        ci: baselineCi(start),
      });

      if (result.state !== 'armed') throw new Error('arm failed');

      await observer.arrange(tx, result.monitor);
    });
  };

  return {
    ownerUserId,
    credentialKey,
    monitorIds,
    rearm,
    turns,
    /** Ends the turn Run of the first Chat, as a failed turn would. */
    endTurn: () =>
      tenantDb.runAs(ownerUserId, (tx) =>
        tx
          .update(runs)
          .set({ status: 'failed', finishedAt: new Date() })
          .where(eq(runs.id, turns[0].runId)),
      ),
    /** The access changes of the carriers stored in the first Chat, oldest first. */
    carriers: () =>
      tenantDb.runAs(ownerUserId, async (tx) =>
        (
          await new MessagesRepository(tx).findByChatId(
            turns[0].chatId,
            ownerUserId,
          )
        )
          .filter((message) => isCarrierOnlyHostMessage(message))
          .map(({ parts }) => JSON.stringify(parts)),
      ),
    laterTurn: () =>
      tenantDb.runAs(ownerUserId, (tx) =>
        new MessagesRepository(tx).hasLaterUserMessage(
          turns[0].chatId,
          ownerUserId,
          turns[0].seq,
        ),
      ),
    jobs,
    jobOptions,
    load,
    /** Runs one job as the queue would deliver it. */
    run: (job: GithubPullRequestMonitorJob) => observer.observe(job),
    deny: (rule: (scope: MonitorScope, url: string) => boolean) => {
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
    expect(
      (await armed.pending(monitor.chatId)).map(({ parts }) => parts),
    ).toEqual([[]]);
    expect(monitor.eligibleAt?.getTime()).toBeGreaterThan(Date.now());
    expect(
      armed.jobs.filter(({ kind }) => kind === 'deliver').map(({ due }) => due),
    ).toEqual([monitor.eligibleAt?.getTime()]);

    await armed.observe();

    expect((await armed.load()).pending).toHaveLength(1);

    const second = reviewAt('r2', new Date(Date.now() + 2000));

    await armed.publish(snapshotOf({}, [review, second]));
    await armed.observe();

    expect((await armed.load()).pending).toHaveLength(2);
    expect(await armed.pending(monitor.chatId)).toHaveLength(1);
  });

  it('schedules the first observation after the arming poll, once per due time', async () => {
    const armed = await arm();
    const [first] = armed.jobs;

    expect(first).toMatchObject({ id: armed.monitorIds[0], kind: 'observe' });
    expect(first.due).toBeGreaterThan(Date.now());
    expect(armed.jobOptions[0]).toMatchObject({
      startAfter: new Date(first.due),
      singletonKey: `${first.id}:observe:${first.due}`,
    });
  });

  it('keeps the first observation of a monitor that is armed again', async () => {
    const armed = await arm();
    const [first] = armed.jobs;

    await armed.rearm();

    expect((await armed.load()).observeAt?.getTime()).toBe(first.due);
    expect(armed.jobs).toEqual([first]);
  });

  it('compares once more just before expiry', async () => {
    const armed = await arm({ seconds: 20 });

    await armed.publish(snapshotOf());
    await armed.observe();

    const { expiresAt } = await armed.load();

    expect(armed.jobs.at(-1)).toMatchObject({
      kind: 'observe',
      due: expiresAt.getTime() - 1000,
    });
  });

  it('announces a review made after the baseline read started', async () => {
    const readAt = new Date(Date.now() - 5000);
    const armed = await arm({ readAt });
    const review = reviewAt('r1', new Date(readAt.getTime() + 1000));

    await armed.publish(snapshotOf({}, [review]));
    await armed.observe();

    expect((await armed.load()).pending).toEqual([
      { kind: 'activity', item: review },
    ]);
  });

  it('keeps a stale monitor stale when a partial read leaves the last snapshot', async () => {
    const armed = await arm();
    const review = reviewAt('r1', new Date(Date.now() + 1000));

    await armed.publish(snapshotOf({}, [review]));
    await armed.fail('rate_limit', new Date());
    await armed.observe();
    await armed.fail('partial', new Date());
    await armed.observe();

    expect(await armed.load()).toMatchObject({
      state: 'stale',
      staleReason: 'rate_limit',
      gapStart: null,
      pending: [{ kind: 'activity', item: review }],
    });
  });

  it('skips a superseded, stopped, or unknown monitor job', async () => {
    const armed = await arm();
    const [first] = armed.jobs;

    await armed.publish(
      snapshotOf({}, [reviewAt('r1', new Date(Date.now() + 1000))]),
    );
    await armed.observe();
    await armed.publish(
      snapshotOf({}, [
        reviewAt('r1', new Date(Date.now() + 1000)),
        reviewAt('r2', new Date(Date.now() + 2000)),
      ]),
    );
    await armed.run(first);
    await armed.run({ ...first, id: crypto.randomUUID() });

    expect((await armed.load()).pending).toHaveLength(1);

    const monitor = await armed.load();

    await tenantDb.runAs(armed.ownerUserId, (tx) =>
      new GithubMonitorStore(tx).stop(monitor, 'stopped'),
    );
    await armed.observe();

    expect((await armed.load()).pending).toHaveLength(1);
  });

  it('treats a partial read as a fresh observation', async () => {
    const armed = await arm();

    await armed.publish(
      snapshotOf({}, [reviewAt('r1', new Date(Date.now() + 1000))]),
    );
    await armed.fail('partial', new Date());
    await armed.observe();

    expect(await armed.load()).toMatchObject({
      state: 'active',
      staleReason: null,
    });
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

  it.each([-1000, 0])(
    'ignores a snapshot %i ms from the baseline',
    async (offset) => {
      const armed = await arm();
      const { observedAt } = await armed.load();

      await armed.replace(
        snapshotOf({ mergeable: 'CONFLICTING' }),
        new Date((observedAt?.getTime() ?? 0) + offset),
      );
      await armed.observe();

      expect((await armed.load()).pending).toEqual([]);
    },
  );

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

  it('marks a rate limit stale from the last good observation, then reports the gap with the next review', async () => {
    const armed = await arm();
    const lastGood = new Date(Date.now() - 120_000);
    const since = new Date(Date.now() - 60_000);

    await armed.replace(snapshotOf(), lastGood);
    await armed.fail('rate_limit', since);
    await armed.observe();

    expect(await armed.load()).toMatchObject({
      state: 'stale',
      staleReason: 'rate_limit',
      staleSince: lastGood,
      accessLostAt: null,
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
    expect(monitor.gapStart).toEqual(lastGood);
  });

  it('makes a batch found close to the expiry eligible at once', async () => {
    const armed = await arm();

    await tenantDb.runAs(armed.ownerUserId, (tx) =>
      tx
        .update(monitors)
        .set({ expiresAt: new Date(Date.now() + 2000) })
        .where(eq(monitors.id, armed.monitorIds[0])),
    );
    await armed.publish(
      snapshotOf({}, [reviewAt('r1', new Date(Date.now() + 1000))]),
    );
    await armed.observe();

    const monitor = await armed.load();

    expect(monitor.batchId).not.toBeNull();
    expect(monitor.eligibleAt?.getTime()).toBeLessThanOrEqual(Date.now());
  });

  it('judges its own source, not a row URL from before a rename, until the row is observed again', async () => {
    const armed = await arm();
    const renamedFrom = 'https://github.com/usestead/old-name/pull/7';

    await database.transaction((tx) =>
      inSystemLane(tx, () =>
        tx
          .update(githubPullRequestObservations)
          .set({ url: renamedFrom, observedAt: new Date(Date.now() - 60_000) })
          .where(
            eq(
              githubPullRequestObservations.credentialKey,
              armed.credentialKey,
            ),
          ),
      ),
    );
    armed.deny((_scope, url) => url !== renamedFrom);
    await armed.observe();

    expect((await armed.load()).state).not.toBe('denied');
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

    await armed.fail('access', new Date());
    await armed.observe();

    expect((await armed.load()).accessLostAt).toEqual(since);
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

  it('stores lost access in a carrier only after the live Run ends, and keeps the turn current', async () => {
    const armed = await arm();
    const since = new Date(Date.now() - 1000);

    await armed.fail('access', since);
    await armed.observe();

    expect(await armed.carriers()).toEqual([]);

    await armed.endTurn();

    const before = await queued(armed);

    await armed.observe();
    await armed.observe();

    const stored = await armed.carriers();

    expect(stored).toHaveLength(1);
    // A carrier starts no Run and creates no delivery.
    expect(await queued(armed)).toEqual(before);
    expect(stored[0]).toContain('"access":"lost"');
    expect(stored[0]).toContain('can no longer read');
    expect(await armed.laterTurn()).toBe(false);
    expect((await armed.load()).batchId).toBeNull();
  });

  it('stores one restored carrier when access returns', async () => {
    const armed = await arm();

    await armed.endTurn();
    await armed.fail('access', new Date(Date.now() - 1000));
    await armed.observe();
    await armed.publish(snapshotOf());
    await armed.observe();
    await armed.observe();

    const stored = await armed.carriers();

    expect(stored.map((parts) => /"access":"(\w+)"/.exec(parts)?.[1])).toEqual([
      'lost',
      'restored',
    ]);
    expect(await armed.load()).toMatchObject({
      state: 'active',
      accessLostAt: null,
      gapReason: 'access',
    });
  });

  it('stores a loss and a return that both happen during a live Run after it ends', async () => {
    const armed = await arm();

    await armed.fail('access', new Date(Date.now() - 1000));
    await armed.observe();
    await armed.publish(snapshotOf());
    await armed.observe();

    expect(await armed.carriers()).toEqual([]);

    await armed.endTurn();
    await armed.observe();

    const stored = await armed.carriers();

    expect(stored.map((parts) => /"access":"(\w+)"/.exec(parts)?.[1])).toEqual([
      'lost',
      'restored',
    ]);
    expect((await armed.load()).accessLostAt).toBeNull();
  });

  it('stores the access items a live Run deferred after the monitor settles and that Run ends', async () => {
    const armed = await arm();

    await armed.fail('access', new Date(Date.now() - 1000));
    await armed.observe();
    await armed.publish(snapshotOf({ state: 'MERGED' }));
    await armed.observe();

    expect((await armed.load()).state).toBe('settled');
    expect(await armed.carriers()).toEqual([]);

    await armed.endTurn();
    await armed.observe();

    const stored = await armed.carriers();

    expect(stored.map((parts) => /"access":"(\w+)"/.exec(parts)?.[1])).toEqual([
      'lost',
      'restored',
    ]);
    expect(await armed.load()).toMatchObject({
      state: 'settled',
      accessLostAt: null,
    });
    expect(await armed.lease()).toEqual([]);
  });

  it('stores no deferred access item from a settled monitor whose read now rejects', async () => {
    const armed = await arm();

    await armed.fail('access', new Date(Date.now() - 1000));
    await armed.observe();
    await armed.publish(snapshotOf({ state: 'MERGED' }));
    await armed.observe();
    await armed.endTurn();
    armed.deny(() => false);
    await armed.observe();

    expect(await armed.carriers()).toEqual([]);
    expect(await armed.load()).toMatchObject({
      state: 'denied',
      observeAt: null,
    });
  });

  it('reads only its own access carrier from a shared Chat', async () => {
    const armed = await arm();

    await armed.endTurn();
    await armed.fail('access', new Date(Date.now() - 1000));
    await armed.observe();

    const first = await armed.load();

    const access = await tenantDb.runAs(armed.ownerUserId, async (tx) => {
      const store = new GithubMonitorStore(tx);

      const other = await store.arm({
        scope: { chatId: first.chatId, ownerUserId: armed.ownerUserId },
        credentialKey: 'installation',
        snapshot: snapshotOf(),
        nodeId: `PR_${crypto.randomUUID()}`,
        seconds: 600,
        readAt: new Date(),
        ci: {},
      });

      if (other.state !== 'armed') throw new Error('arm failed');

      // A newer carrier of another monitor in the same Chat.
      await new MessagesRepository(tx).create({
        chatId: first.chatId,
        role: 'user',
        senderUserId: null,
        parts: [
          createPullRequestAccessItem({
            runId: armed.turns[0].runId,
            monitorId: other.monitor.id,
            url: other.monitor.source,
            access: 'restored',
            since: new Date(),
          }),
        ],
      });

      return {
        first: await store.lastAccess(first),
        other: await store.lastAccess(other.monitor),
      };
    });

    expect(access).toEqual({ first: 'lost', other: 'restored' });
  });

  it('stores no access carrier for a rate limit', async () => {
    const armed = await arm();

    await armed.endTurn();
    await armed.fail('rate_limit', new Date(Date.now() - 1000));
    await armed.observe();
    await armed.publish(snapshotOf());
    await armed.observe();

    expect(await armed.carriers()).toEqual([]);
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
        readAt: new Date(),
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

/**
 * The source as the github feature builds it, over this database. `denied`
 * names one URL that `read` rejects; `concurrency` is the Run worker profile.
 */
async function sourceWith(
  options: { denied?: string; concurrency?: number | null } = {},
) {
  const tryIdle = vi.fn<MonitorRunService['tryIdle']>(() => Promise.resolve());

  const queue = {
    enqueue: vi.fn<Queue['enqueue']>(() => Promise.resolve(null)),
    ensureQueue: vi.fn<Queue['ensureQueue']>(() => Promise.resolve()),
    consume: vi.fn<Queue['consume']>(() => Promise.resolve('worker')),
    schedule: vi.fn<Queue['schedule']>(() => Promise.resolve()),
  };

  const testing = await Test.createTestingModule({
    providers: [
      GithubPullRequestSource,
      { provide: QUEUE, useValue: queue },
      {
        provide: InstanceConfigService,
        useValue: {
          config: {
            ...BUILT_IN_DEFAULTS,
            tools: { ...BUILT_IN_DEFAULTS.tools, allowed: ['monitor', 'read'] },
            github: { token: 'test-token' },
          },
          productUserAgent: 'stead/test',
        },
      },
      {
        provide: WorkerProfileService,
        useValue: {
          concurrencyFor: () =>
            options.concurrency === undefined ? 2 : options.concurrency,
        },
      },
      { provide: 'DB_DEV', useValue: database },
      {
        provide: TOOL_PERMISSION_POLICY,
        useValue: compileToolPermissionMap(
          {
            monitor: { allow: true },
            read: {
              allow: true,
              reject:
                options.denied === undefined
                  ? []
                  : [{ field: 'path', literal: options.denied }],
            },
          },
          'github-source',
        ),
      },
      { provide: MonitorRunService, useValue: { tryIdle } },
    ],
  }).compile();

  return {
    source: testing.get(GithubPullRequestSource),
    queue,
    tryIdle,
    /** Delivers one job to the monitor queue's consumer, as pg-boss would. */
    deliver: async (job: GithubPullRequestMonitorJob) => {
      const call = queue.consume.mock.calls.find(
        ([name]) => name === GITHUB_MONITOR_QUEUE,
      );

      if (call === undefined) throw new Error('no monitor consumer');
      await call[1](job, { id: 'job', queue: GITHUB_MONITOR_QUEUE.name });
    },
  };
}

/** An armed monitor with one pending review batch. */
async function withBatch() {
  const armed = await arm();

  await armed.publish(
    snapshotOf({}, [reviewAt('r1', new Date(Date.now() + 1000))]),
  );
  await armed.observe();

  const monitor = await armed.load();

  return {
    armed,
    monitor,
    scope: { chatId: monitor.chatId, ownerUserId: monitor.ownerUserId },
  };
}

describe('GithubPullRequestSource', () => {
  it.each([
    ['https://github.com/usestead/stead/pull/7', true],
    ['http://github.com/usestead/stead/pull/7', false],
    ['https://gitlab.com/usestead/stead/pull/7', false],
    ['https://github.com/usestead/stead/issues/7', false],
    ['github.com/usestead/stead/pull/7', false],
  ])('claims %s: %s', async (path, claimed) => {
    const { source } = await sourceWith();

    expect(source.claims(path)).toBe(claimed);
  });

  it('registers nothing on a worker profile that runs no Runs', async () => {
    const { source, queue } = await sourceWith({ concurrency: null });

    await source.start();

    expect(queue.ensureQueue).not.toHaveBeenCalled();
    expect(queue.consume).not.toHaveBeenCalled();
  });

  it('routes observe jobs to the observer and deliver jobs to the Run worker', async () => {
    const { source, queue, tryIdle, deliver } = await sourceWith({
      concurrency: 3,
    });

    await source.start();

    expect(queue.ensureQueue).toHaveBeenCalledWith(GITHUB_MONITOR_QUEUE);
    expect(queue.consume).toHaveBeenCalledWith(
      GITHUB_MONITOR_QUEUE,
      expect.any(Function),
      { pollingIntervalSeconds: 0.5, concurrency: 3 },
    );

    const job = githubPullRequestMonitorJobSchema.parse({
      id: crypto.randomUUID(),
      chatId: crypto.randomUUID(),
      ownerUserId: crypto.randomUUID(),
      due: Date.now(),
      kind: 'deliver',
    });

    await deliver(job);
    await deliver({ ...job, kind: 'observe' });

    expect(tryIdle).toHaveBeenCalledTimes(1);
    expect(tryIdle).toHaveBeenCalledWith(job, {
      monitorId: job.id,
      due: job.due,
    });
  });

  it('stops an observed monitor whose URL read now rejects', async () => {
    const armed = await arm();
    const { source: url } = await armed.load();
    const { source, deliver } = await sourceWith({ denied: url });

    await source.start();
    await armed.publish(
      snapshotOf({}, [reviewAt('r1', new Date(Date.now() + 1000))]),
    );

    const job = armed.jobs.findLast(({ kind }) => kind === 'observe');

    if (job === undefined) throw new Error('no observe job');
    await deliver(job);

    expect((await armed.load()).state).toBe('denied');
  });

  it('offers a pending batch whose URL read admits, with its notice and retry', async () => {
    const { monitor, scope } = await withBatch();
    const { source, queue } = await sourceWith();
    const now = new Date((monitor.eligibleAt?.getTime() ?? 0) + 1);

    const batches = await tenantDb.runAs(scope.ownerUserId, (tx) =>
      source.batches(tx, scope, now),
    );

    expect(
      batches.map(({ monitorId, source: url, delivery }) => [
        monitorId,
        url,
        delivery.id,
      ]),
    ).toEqual([[monitor.id, monitor.source, monitor.batchId]]);

    const [batch] = batches;

    expect(batch.revision).toBe(
      JSON.stringify([monitor.source, monitor.pending]),
    );
    const prepared = await batch.prepare(crypto.randomUUID());

    expect(JSON.stringify(prepared.item)).toContain('r1');

    await tenantDb.runAs(scope.ownerUserId, async (tx) => {
      await batch.retry(tx, monitor.expiresAt);
      await batch.retry(tx, new Date(monitor.expiresAt.getTime() - 1));
    });

    expect(queue.enqueue.mock.calls.map(([, payload]) => payload)).toEqual([
      expect.objectContaining({
        id: monitor.id,
        kind: 'deliver',
        due: monitor.expiresAt.getTime() - 1,
      }),
    ]);

    await tenantDb.runAs(scope.ownerUserId, (tx) => prepared.advance(tx));

    expect(
      (await withBatchReload(monitor.id, scope.ownerUserId)).batchId,
    ).toBeNull();
  });

  it('denies a pending batch whose URL read now rejects', async () => {
    const { monitor, scope } = await withBatch();
    const { source } = await sourceWith({ denied: monitor.source });
    const now = new Date((monitor.eligibleAt?.getTime() ?? 0) + 1);

    const batches = await tenantDb.runAs(scope.ownerUserId, (tx) =>
      source.batches(tx, scope, now),
    );

    expect(batches).toEqual([]);
    expect((await withBatchReload(monitor.id, scope.ownerUserId)).state).toBe(
      'denied',
    );
  });

  it('offers nothing for a monitor without a batch', async () => {
    const armed = await arm();
    const { chatId, ownerUserId } = await armed.load();
    const { source } = await sourceWith();

    const batches = await tenantDb.runAs(ownerUserId, (tx) =>
      source.batches(tx, { chatId, ownerUserId }, new Date()),
    );

    expect(batches).toEqual([]);
  });

  it('reports the batch window, the Run delay, and a denial', async () => {
    const { monitor, scope } = await withBatch();
    const { source } = await sourceWith();
    const eligibleAt = monitor.eligibleAt?.getTime() ?? 0;

    const rows = await tenantDb.runAs(scope.ownerUserId, (tx) =>
      tx.select().from(monitors).where(eq(monitors.id, monitor.id)),
    );

    const views = await tenantDb.runAs(scope.ownerUserId, async (tx) => ({
      waiting: await source.inspect(
        tx,
        rows,
        new Date(eligibleAt - 1),
        'run_active',
      ),
      due: await source.inspect(tx, rows, new Date(eligibleAt), 'run_active'),
    }));

    expect(views.waiting[0]).toMatchObject({
      id: monitor.id,
      sourceKind: 'github_pull_request',
      state: monitor.state,
      source: monitor.source,
      delayReason: 'batch_window',
    });
    expect(views.due[0]).toMatchObject({ delayReason: 'run_active' });

    const { source: denying } = await sourceWith({ denied: monitor.source });

    const denied = await tenantDb.runAs(scope.ownerUserId, async (tx) => ({
      first: await denying.inspect(tx, rows, new Date(), null),
      again: await denying.inspect(tx, rows, new Date(), null),
    }));

    expect(denied).toEqual({
      first: [{ id: monitor.id, state: 'denied' }],
      again: [{ id: monitor.id, state: 'denied' }],
    });
    expect((await withBatchReload(monitor.id, scope.ownerUserId)).state).toBe(
      'denied',
    );
  });

  it('reports no delay for a monitor without a batch', async () => {
    const armed = await arm();
    const monitor = await armed.load();
    const { source } = await sourceWith();

    const views = await tenantDb.runAs(monitor.ownerUserId, async (tx) =>
      source.inspect(
        tx,
        await tx.select().from(monitors).where(eq(monitors.id, monitor.id)),
        new Date(),
        'run_active',
      ),
    );

    expect(views[0]).toMatchObject({ id: monitor.id, delayReason: null });
  });

  it('deletes the lease of a monitor that ends', async () => {
    const armed = await arm();
    const monitor = await armed.load();
    const { source } = await sourceWith();

    await tenantDb.runAs(monitor.ownerUserId, (tx) =>
      source.end(tx, [monitor]),
    );

    expect(await armed.lease()).toEqual([]);
  });

  it('drops the pending changes of a withdrawn batch', async () => {
    const { monitor, scope } = await withBatch();
    const { source } = await sourceWith();

    expect(monitor.pending).not.toEqual([]);

    await tenantDb.runAs(scope.ownerUserId, (tx) =>
      source.withdrawn(tx, monitor.id),
    );

    expect(
      (await withBatchReload(monitor.id, scope.ownerUserId)).pending,
    ).toEqual([]);
  });
});

async function withBatchReload(id: string, ownerUserId: string) {
  const [row] = await tenantDb.runAs(ownerUserId, (tx) =>
    new GithubMonitorStore(tx).byIds([id]),
  );

  return row;
}
