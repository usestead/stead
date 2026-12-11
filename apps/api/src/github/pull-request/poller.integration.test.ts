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
import { TenantDbService } from '../../db/tenant-db.service';
import {
  pullRequestNode,
  scriptedGithubApi,
} from '../../testing/github-pull-request-api';
import { GithubPullRequestPoller } from './poller';
import { projectionSchema, toSnapshot } from './snapshot';
import { GithubMonitorStore, inSystemLane } from './store';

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

async function armTwoChats() {
  const credential = `poller-${crypto.randomUUID()}`;
  const ownerUserId = crypto.randomUUID();
  const node = `PR_${crypto.randomUUID()}`;

  await tenantDb.runAs(ownerUserId, (tx) =>
    tx.insert(users).values({ id: ownerUserId }),
  );
  owners.push(ownerUserId);

  const snapshot = toSnapshot(
    projectionSchema.parse(pullRequestNode({ id: node })),
    {
      now: new Date(Date.now() - 120_000),
    },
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
        ci: {},
      });

      if (result.state === 'armed') ids.push(result.monitor.id);
    }

    return ids;
  });

  return { ownerUserId, node, credential, monitorIds: armed };
}

function pollerWith(nodeId: string) {
  const api = scriptedGithubApi(() => ({
    data: {
      nodes: [pullRequestNode({ id: nodeId, mergeable: 'CONFLICTING' })],
    },
  }));

  const enqueue = vi.fn();

  const poller = new GithubPullRequestPoller(
    database,
    {
      enqueue,
      ensureQueue: vi.fn(),
      consume: vi.fn(),
      schedule: vi.fn(),
    },
    { token: () => 'secret', userAgent: 'test', createFetch: api.createFetch },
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
