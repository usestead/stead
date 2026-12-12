import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres, { type Sql } from 'postgres';

import { ChatsRepository } from '../../chats/chats-repository';
import { users } from '../../db/schema/auth';
import {
  githubPullRequestLeases,
  githubPullRequestObservations,
} from '../../db/schema/monitors';
import { startMigratedPostgres } from '../../testing/migrated-postgres';
import { TenantDbService } from '../../db/tenant-db.service';
import { MonitorRegistry } from '../../runs/monitor-registry';
import type { MonitorSource } from '../../runs/monitor-source';
import {
  pullRequestNode,
  scriptedGithubApi,
  type ApiReply,
  type GraphqlCall,
  type NodeOptions,
} from '../../testing/github-pull-request-api';
import { GithubPullRequestPoller } from './poller';
import { projectionSchema, toSnapshot } from './snapshot';
import { GithubMonitorStore, endGithubMonitors, inSystemLane } from './store';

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

async function armTwoChats(
  options: {
    node?: NodeOptions;
    changedAgoMs?: number;
    credential?: string;
    readAt?: Date;
  } = {},
) {
  const credential = options.credential ?? `poller-${crypto.randomUUID()}`;
  const ownerUserId = crypto.randomUUID();
  const node = `PR_${crypto.randomUUID()}`;

  await tenantDb.runAs(ownerUserId, (tx) =>
    tx.insert(users).values({ id: ownerUserId }),
  );
  owners.push(ownerUserId);

  const snapshot = toSnapshot(
    projectionSchema.parse(pullRequestNode({ ...options.node, id: node })),
    { now: new Date(Date.now() - (options.changedAgoMs ?? 120_000)) },
  );

  const armed = await tenantDb.runAs(ownerUserId, async (tx) => {
    const chats = new ChatsRepository(tx);
    const ids: Array<string> = [];

    for (const title of ['one', 'two']) {
      const chat = await chats.create({ ownerUserId, title });

      const result = await new GithubMonitorStore(tx).arm({
        scope: { chatId: chat.id, ownerUserId },
        credentialKey: credential,
        snapshot,
        nodeId: node,
        seconds: 600,
        readAt: options.readAt ?? new Date(),
        ci: {},
      });

      if (result.state === 'armed') ids.push(result.monitor.id);
    }

    return ids;
  });

  return { ownerUserId, node, credential, monitorIds: armed };
}

/** Answers every projection with `nodeIds`, each as `node` says. */
function pollerWith(nodeId: string | Array<string>, node: NodeOptions = {}) {
  const ids = Array.isArray(nodeId) ? nodeId : [nodeId];

  return pollerAnswering((call) => {
    const asked = call.variables['ids'];

    return {
      data: {
        nodes: (Array.isArray(asked) ? asked : ids).map((id) =>
          pullRequestNode({ mergeable: 'CONFLICTING', ...node, id }),
        ),
      },
    };
  });
}

function pollerAnswering(respond: (call: GraphqlCall) => ApiReply) {
  const api = scriptedGithubApi(respond);
  const enqueue = vi.fn();

  const poller = new GithubPullRequestPoller(
    database,
    {
      enqueue,
      ensureQueue: vi.fn(),
      consume: vi.fn(),
      schedule: vi.fn(),
    },
    {
      token: () => 'secret',
      openSession: api.createFetch,
    },
  );

  return { api, enqueue, poller };
}

const observationOf = (node: string) =>
  database.transaction((tx) =>
    inSystemLane(tx, () =>
      tx
        .select()
        .from(githubPullRequestObservations)
        .where(eq(githubPullRequestObservations.prNodeId, node)),
    ),
  );

describe('GithubPullRequestPoller', () => {
  it('sends one projection request for one pull request watched from two Chats, then queues a successor', async () => {
    const { node, credential } = await armTwoChats();
    const { api, enqueue, poller } = pollerWith(node);

    await poller.poll(credential);

    const projections = api.calls.filter(({ query }) =>
      query.includes('nodes('),
    );

    expect(projections).toHaveLength(1);
    expect(projections[0]?.variables).toMatchObject({ ids: [node] });

    const [row] = await observationOf(node);

    expect(row?.snapshot).toMatchObject({ mergeable: 'CONFLICTING' });
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(enqueue.mock.calls[0]?.[2]).toMatchObject({
      singletonKey: credential,
    });

    const { startAfter } = z
      .object({ startAfter: z.date() })
      .parse(enqueue.mock.calls[0]?.[2]);

    expect(startAfter.getTime() - Date.now()).toBeLessThanOrEqual(60_500);
  });

  it('does not observe again before the pull request is due', async () => {
    const { node, credential } = await armTwoChats();
    const { api, poller } = pollerWith(node);

    await poller.poll(credential);
    await poller.poll(credential);

    expect(
      api.calls.filter(({ query }) => query.includes('nodes(')),
    ).toHaveLength(1);
  });

  it('deletes the lease and the observation when its last monitor ends, and sends no successor', async () => {
    const { ownerUserId, node, credential, monitorIds } = await armTwoChats();
    const { api, enqueue, poller } = pollerWith(node);

    await tenantDb.runAs(ownerUserId, async (tx) => {
      const store = new GithubMonitorStore(tx);
      const rows = await store.byIds(monitorIds);

      for (const row of rows)
        await store.stop(
          { id: row.id, chatId: row.chatId, ownerUserId },
          'stopped',
        );
    });

    await poller.poll(credential);

    const leases = await database.transaction((tx) =>
      inSystemLane(tx, () =>
        tx
          .select()
          .from(githubPullRequestLeases)
          .where(eq(githubPullRequestLeases.prNodeId, node)),
      ),
    );

    expect(api.calls).toEqual([]);
    expect(leases).toEqual([]);
    expect(await observationOf(node)).toEqual([]);
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('observes a lease whose observation row is missing', async () => {
    const { node, credential } = await armTwoChats();
    const { api, poller } = pollerWith(node);

    await database.transaction((tx) =>
      inSystemLane(tx, () =>
        tx
          .delete(githubPullRequestObservations)
          .where(eq(githubPullRequestObservations.prNodeId, node)),
      ),
    );

    await poller.poll(credential);

    expect(api.calls).toHaveLength(1);
    expect(await observationOf(node)).toHaveLength(1);
  });
});

/** Makes the pull request due now, as if its next poll time had passed. */
const makeDue = (node: string) =>
  database.transaction((tx) =>
    inSystemLane(tx, () =>
      tx
        .update(githubPullRequestObservations)
        .set({ nextPollAt: new Date(Date.now() - 1000) })
        .where(eq(githubPullRequestObservations.prNodeId, node)),
    ),
  );

const projectionsOf = (api: ReturnType<typeof scriptedGithubApi>) =>
  api.calls.filter(({ query }) => query.includes('nodes('));

/** The time from an observation to the next one it schedules, in ms. */
async function cadenceOf(node: string): Promise<number> {
  const [row] = await observationOf(node);

  if (row === undefined)
    throw new Error('The pull request has no observation.');

  return row.nextPollAt.getTime() - row.observedAt.getTime();
}

const successorWait = (enqueue: ReturnType<typeof vi.fn>) => {
  const { startAfter } = z
    .object({ startAfter: z.date() })
    .parse(enqueue.mock.calls.at(-1)?.[2]);

  return startAfter.getTime() - Date.now();
};

describe('GithubPullRequestPoller cadence', () => {
  it('observes again within 75 s while a check of the head is pending', async () => {
    const pending: NodeOptions = {
      mergeable: 'CONFLICTING',
      rollup: {
        state: 'FAILURE',
        checkRuns: [
          { state: 'FAILURE', count: 1 },
          { state: 'IN_PROGRESS', count: 14 },
        ],
      },
    };

    const { node, credential } = await armTwoChats({
      node: pending,
      changedAgoMs: 3_600_000,
    });

    const { enqueue, poller } = pollerWith(node, pending);

    await poller.poll(credential);

    expect(await cadenceOf(node)).toBeLessThanOrEqual(75_000);
    expect(successorWait(enqueue)).toBeLessThanOrEqual(60_500);
  });

  it('observes again within 75 s for 10 minutes after a change', async () => {
    const { node, credential } = await armTwoChats({
      changedAgoMs: 3_600_000,
    });

    const { poller } = pollerWith(node, { mergeable: 'CONFLICTING' });

    await poller.poll(credential);

    expect(await cadenceOf(node)).toBeLessThanOrEqual(75_000);
  });

  it('uses the slow cadence, within 315 s, once a settled pull request is quiet for 10 minutes', async () => {
    const { node, credential } = await armTwoChats({
      node: { mergeable: 'CONFLICTING' },
      changedAgoMs: 3_600_000,
    });

    const { enqueue, poller } = pollerWith(node);

    await poller.poll(credential);

    const cadence = await cadenceOf(node);

    expect(cadence).toBeGreaterThan(75_000);
    expect(cadence).toBeLessThanOrEqual(315_000);
    // The chain still runs at least once a minute for pull requests armed later.
    expect(successorWait(enqueue)).toBeLessThanOrEqual(60_500);
  });

  it('polls a pull request armed while the chain is parked on its next run', async () => {
    const credential = `poller-${crypto.randomUUID()}`;
    const quiet = await armTwoChats({ credential, changedAgoMs: 3_600_000 });
    const first = pollerWith(quiet.node, { mergeable: 'MERGEABLE' });

    await first.poller.poll(credential);

    const parked = successorWait(first.enqueue);
    const armed = await armTwoChats({ credential });
    const next = pollerWith([quiet.node, armed.node]);

    await next.poller.poll(credential);

    expect(parked).toBeLessThanOrEqual(60_500);
    expect(projectionsOf(next.api)).toHaveLength(1);
    expect(projectionsOf(next.api)[0]?.variables).toEqual({
      ids: [armed.node],
    });
  });
});

describe('GithubPullRequestPoller ends polling', () => {
  const githubEndOnly: MonitorSource = {
    kind: 'github_pull_request',
    claims: () => false,
    attach: () => Promise.reject(new Error('not attached here')),
    batches: () => Promise.resolve([]),
    inspect: () => Promise.resolve([]),
    withdrawn: () => Promise.resolve(),
    end: endGithubMonitors,
  };

  it('stops polling a pull request within one run of the archive of its Chats', async () => {
    const { ownerUserId, node, credential, monitorIds } = await armTwoChats();
    const registry = new MonitorRegistry([githubEndOnly]);

    await tenantDb.runAs(ownerUserId, async (tx) => {
      for (const row of await new GithubMonitorStore(tx).byIds(monitorIds))
        await registry.archive(tx, { chatId: row.chatId, ownerUserId });
    });

    const { api, poller } = pollerWith(node);

    await poller.poll(credential);

    expect(api.calls).toEqual([]);
    expect(await observationOf(node)).toEqual([]);
  });

  it('never observes a merged pull request again', async () => {
    const { node, credential } = await armTwoChats();
    const { api, poller } = pollerWith(node, { state: 'MERGED' });

    await poller.poll(credential);
    await makeDue(node);
    await poller.poll(credential);

    expect(projectionsOf(api)).toHaveLength(1);
    expect((await observationOf(node))[0]?.snapshot).toMatchObject({
      state: 'MERGED',
    });
  });

  it('waits for the lease, not a past deadline, while only a merged pull request is leased', async () => {
    const { node, credential } = await armTwoChats();
    const { enqueue, poller } = pollerWith(node, { state: 'MERGED' });

    await poller.poll(credential);
    await makeDue(node);
    await poller.poll(credential);

    const { startAfter } = z
      .object({ startAfter: z.date() })
      .parse(enqueue.mock.calls.at(-1)?.[2]);

    expect(startAfter.getTime() - Date.now()).toBeGreaterThan(50_000);
  });
});

describe('GithubPullRequestPoller.start', () => {
  it('keys the restart cron by the credential, so a cron tick cannot add a second chain', async () => {
    const schedule = vi.fn();

    const poller = new GithubPullRequestPoller(
      database,
      { enqueue: vi.fn(), ensureQueue: vi.fn(), consume: vi.fn(), schedule },
      {
        token: () => undefined,
        openSession: scriptedGithubApi(() => ({ data: {} })).createFetch,
      },
    );

    await poller.start(1);

    expect(schedule).toHaveBeenCalledWith(
      expect.anything(),
      '* * * * *',
      { credentialKey: 'installation' },
      { key: 'installation', singletonKey: 'installation' },
    );
  });
});

describe('GithubPullRequestPoller observation time', () => {
  it('stamps the observation with the time before its reads, so the next activity read covers them', async () => {
    const { node, credential } = await armTwoChats();
    let firstRequestAt: number | undefined;

    await makeDue(node);
    await pollerAnswering(() => {
      firstRequestAt ??= Date.now();

      const until = Date.now() + 5;

      while (Date.now() < until);

      return { data: { nodes: [pullRequestNode({ id: node })] } };
    }).poller.poll(credential);

    const [row] = await observationOf(node);

    expect(row?.observedAt.getTime()).toBeLessThanOrEqual(firstRequestAt ?? 0);
  });
});

describe('GithubPullRequestPoller baseline activity', () => {
  it('reads activity posted while a monitor armed, although the counts are unchanged', async () => {
    const readAt = new Date(Date.now() - 10_000);
    const postedAt = new Date(readAt.getTime() + 2000).toISOString();
    const node = { reviews: 1, updatedAt: postedAt };
    const { node: id, credential } = await armTwoChats({ node, readAt });

    await makeDue(id);
    await pollerAnswering(({ variables }) =>
      'before' in variables
        ? {
            data: {
              node: {
                reviews: {
                  pageInfo: { hasPreviousPage: false, startCursor: null },
                  nodes: [
                    {
                      id: 'r-armed',
                      author: { login: 'octocat' },
                      url: 'https://github.com/usestead/stead/pull/7#r-armed',
                      submittedAt: postedAt,
                    },
                  ],
                },
                comments: {
                  pageInfo: { hasPreviousPage: false, startCursor: null },
                  nodes: [],
                },
              },
            },
          }
        : { data: { nodes: [pullRequestNode({ ...node, id })] } },
    ).poller.poll(credential);

    const [row] = await observationOf(id);

    const items = z
      .object({ items: z.array(z.object({ id: z.string() })) })
      .parse(row?.snapshot).items;

    expect(items.map((item) => item.id)).toEqual(['r-armed']);
  });
});

describe('GithubPullRequestPoller read failures', () => {
  const failureOf = async (node: string) => {
    const [row] = await observationOf(node);

    return {
      reason: row?.failureReason,
      since: row?.failureSince?.getTime(),
      retryInMs: (row?.nextPollAt.getTime() ?? 0) - Date.now(),
      snapshot: row?.snapshot,
    };
  };

  it('records a lost pull request as an access failure and retries it at the slow cadence', async () => {
    const { node, credential } = await armTwoChats();

    await makeDue(node);
    await pollerAnswering(() => ({
      data: { nodes: [null] },
      errors: [{ type: 'NOT_FOUND', path: ['nodes', 0] }],
    })).poller.poll(credential);

    const failure = await failureOf(node);

    expect(failure.reason).toBe('access');
    expect(failure.since).toBeDefined();
    expect(failure.snapshot).not.toBeNull();
    expect(failure.retryInMs).toBeGreaterThan(290_000);
    expect(failure.retryInMs).toBeLessThanOrEqual(300_000);
  });

  it('records a nested field error as partial and keeps the last snapshot', async () => {
    const { node, credential } = await armTwoChats();
    const [before] = await observationOf(node);

    await makeDue(node);
    await pollerAnswering(() => ({
      data: { nodes: [pullRequestNode({ id: node, state: 'MERGED' })] },
      errors: [
        {
          type: 'FORBIDDEN',
          path: [
            'nodes',
            0,
            'commits',
            'nodes',
            0,
            'commit',
            'statusCheckRollup',
          ],
        },
      ],
    })).poller.poll(credential);

    const failure = await failureOf(node);

    expect(failure.reason).toBe('partial');
    expect(failure.snapshot).toEqual(before?.snapshot);
  });

  it('keeps the first failure time across repeated transient failures and retries at the fast cadence', async () => {
    const { node, credential } = await armTwoChats();

    const { poller } = pollerAnswering(() => ({
      type: 'call_timeout',
      message: 'The request timed out.',
    }));

    await makeDue(node);
    await poller.poll(credential);

    const first = await failureOf(node);

    await makeDue(node);
    await poller.poll(credential);

    const second = await failureOf(node);

    expect(first.reason).toBe('transient');
    expect(second.since).toBe(first.since);
    expect(second.retryInMs).toBeGreaterThan(50_000);
    expect(second.retryInMs).toBeLessThanOrEqual(60_000);
  });

  it('records a rate limit and retries when the GitHub wait ends', async () => {
    const { node, credential } = await armTwoChats();

    await makeDue(node);
    await pollerAnswering(() => ({
      type: 'http_status',
      message: 'GitHub answered 429.',
      httpStatus: 429,
      rateLimit: { retryAfter: '120' },
    })).poller.poll(credential);

    const failure = await failureOf(node);

    expect(failure.reason).toBe('rate_limit');
    expect(failure.retryInMs).toBeGreaterThan(110_000);
    expect(failure.retryInMs).toBeLessThanOrEqual(120_000);
  });

  it('records a rejected token as a credential failure', async () => {
    const { node, credential } = await armTwoChats();

    await makeDue(node);
    await pollerAnswering(() => ({
      type: 'http_status',
      message: 'GitHub answered 401.',
      httpStatus: 401,
    })).poller.poll(credential);

    expect((await failureOf(node)).reason).toBe('credential');
  });

  it('keeps a 403 rate limit a rate limit, not lost access', async () => {
    const { node, credential } = await armTwoChats();

    await makeDue(node);
    await pollerAnswering(() => ({
      type: 'http_status',
      message: 'GitHub answered 403.',
      httpStatus: 403,
      rateLimit: { retryAfter: '120' },
    })).poller.poll(credential);

    expect((await failureOf(node)).reason).toBe('rate_limit');
  });

  it('keeps a 403 rate limit whose wait already ended a rate limit', async () => {
    const { node, credential } = await armTwoChats();

    await makeDue(node);
    await pollerAnswering(() => ({
      type: 'http_status',
      message: 'GitHub answered 403.',
      httpStatus: 403,
      rateLimit: { retryAfter: '0' },
    })).poller.poll(credential);

    expect((await failureOf(node)).reason).toBe('rate_limit');
  });

  it.each([403, 404])(
    'records lost access for an HTTP %i that is not a rate limit',
    async (httpStatus) => {
      const { node, credential } = await armTwoChats();

      await makeDue(node);
      await pollerAnswering(() => ({
        type: 'http_status',
        message: `GitHub answered ${httpStatus}.`,
        httpStatus,
      })).poller.poll(credential);

      expect((await failureOf(node)).reason).toBe('access');
    },
  );
});
