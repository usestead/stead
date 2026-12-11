import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres, { type Sql } from 'postgres';

import { ChatsRepository } from '../../chats/chats-repository';
import { users } from '../../db/schema/auth';
import {
  githubPullRequestLeases,
  githubPullRequestMonitors,
  githubPullRequestObservations,
  monitors,
} from '../../db/schema/monitors';
import { TenantDbService, type Db } from '../../db/tenant-db.service';
import { MAX_MONITORS_PER_CHAT } from '../../runs/monitor-store';
import { projectionSchema, toSnapshot } from './snapshot';
import { pullRequestNode } from '../../testing/github-pull-request-api';
import { GithubMonitorStore, inSystemLane, writeObservation } from './store';

const databaseUrl = process.env['TEST_DATABASE_URL'];

if (databaseUrl === undefined)
  throw new Error('Run this suite with pnpm --filter api test:integration.');

let client: Sql;
let tenantDb: TenantDbService;
const owners: Array<string> = [];

beforeAll(() => {
  client = postgres(databaseUrl, { max: 3 });
  tenantDb = new TenantDbService(drizzle({ client }));
});

afterAll(async () => {
  for (const id of owners)
    await tenantDb.runAs(id, (tx) => tx.delete(users).where(eq(users.id, id)));

  await client.end();
});

async function createOwner(): Promise<string> {
  const id = crypto.randomUUID();

  await tenantDb.runAs(id, (tx) => tx.insert(users).values({ id }));
  owners.push(id);

  return id;
}

const snapshotFor = (id: string) =>
  toSnapshot(projectionSchema.parse(pullRequestNode({ id })), {
    now: new Date(),
  });

async function arm(tx: Db, ownerUserId: string, chatId: string, node: string) {
  return new GithubMonitorStore(tx).arm({
    scope: { chatId, ownerUserId },
    credentialKey: 'installation',
    snapshot: snapshotFor(node),
    nodeId: node,
    seconds: 600,
    ci: {},
  });
}

async function fixture() {
  const ownerUserId = await createOwner();
  const otherOwner = await createOwner();

  const chatId = await tenantDb.runAs(ownerUserId, async (tx) => {
    const chat = await new ChatsRepository(tx).create({
      ownerUserId,
      title: 'Pull request',
    });

    return chat.id;
  });

  return { ownerUserId, otherOwner, chatId };
}

describe('GithubMonitorStore.arm', () => {
  it('stores one monitor with its lease and observation, and returns it again for the same pull request', async () => {
    const { ownerUserId, chatId } = await fixture();
    const node = `PR_${crypto.randomUUID()}`;

    const first = await tenantDb.runAs(ownerUserId, (tx) =>
      arm(tx, ownerUserId, chatId, node),
    );

    const second = await tenantDb.runAs(ownerUserId, (tx) =>
      arm(tx, ownerUserId, chatId, node),
    );

    expect(first.state).toBe('armed');
    expect(second).toMatchObject({
      state: 'armed',
      monitor: { id: first.state === 'armed' ? first.monitor.id : '' },
    });

    const lanes = await tenantDb.runAs(ownerUserId, (tx) =>
      inSystemLane(tx, async () => ({
        leases: await tx
          .select()
          .from(githubPullRequestLeases)
          .where(eq(githubPullRequestLeases.prNodeId, node)),
        observations: await tx
          .select()
          .from(githubPullRequestObservations)
          .where(eq(githubPullRequestObservations.prNodeId, node)),
      })),
    );

    expect(lanes.leases).toHaveLength(1);
    expect(lanes.observations).toHaveLength(1);
  });

  it('counts a pull request monitor against the eight-monitor Chat cap', async () => {
    const { ownerUserId, chatId } = await fixture();

    const results = await tenantDb.runAs(ownerUserId, async (tx) => {
      const states: Array<string> = [];

      for (let index = 0; index <= MAX_MONITORS_PER_CHAT; index += 1)
        states.push(
          (await arm(tx, ownerUserId, chatId, `PR_${crypto.randomUUID()}`))
            .state,
        );

      return states;
    });

    expect(results.filter((state) => state === 'armed')).toHaveLength(
      MAX_MONITORS_PER_CHAT,
    );
    expect(results.at(-1)).toBe('limit');
  });
});

describe('GitHub pull request tables fail closed', () => {
  it('shows a tenant transaction no row of the shared tables, and none of another Owner monitors', async () => {
    const { ownerUserId, otherOwner, chatId } = await fixture();
    const node = `PR_${crypto.randomUUID()}`;

    await tenantDb.runAs(ownerUserId, (tx) =>
      arm(tx, ownerUserId, chatId, node),
    );

    const seen = await tenantDb.runAs(ownerUserId, async (tx) => ({
      observations: await tx.select().from(githubPullRequestObservations),
      leases: await tx.select().from(githubPullRequestLeases),
      own: await tx.select().from(githubPullRequestMonitors),
    }));

    expect(seen.observations).toEqual([]);
    expect(seen.leases).toEqual([]);
    expect(seen.own.filter((row) => row.prNodeId === node)).toHaveLength(1);

    const other = await tenantDb.runAs(otherOwner, async (tx) => ({
      detail: await tx
        .select()
        .from(githubPullRequestMonitors)
        .where(eq(githubPullRequestMonitors.prNodeId, node)),
      common: await tx
        .select()
        .from(monitors)
        .where(eq(monitors.chatId, chatId)),
    }));

    expect(other.detail).toEqual([]);
    expect(other.common).toEqual([]);
  });

  it('refuses a tenant write to the shared tables outside the system lane', async () => {
    const { ownerUserId } = await fixture();

    await expect(
      tenantDb.runAs(ownerUserId, (tx) =>
        writeObservation(tx, {
          credentialKey: 'installation',
          prNodeId: `PR_${crypto.randomUUID()}`,
          url: 'https://github.com/usestead/stead/pull/7',
          snapshot: snapshotFor('x'),
          observedAt: new Date(),
          nextPollAt: new Date(),
        }),
      ),
    ).rejects.toMatchObject({ cause: { code: '42501' } });
  });

  it('reads no monitor row without identity', async () => {
    const rows = await client.begin(async (sql) => {
      await sql`select set_config('app.current_user_id', '', true)`;

      return sql`select 1 from github_pull_request_monitors`;
    });

    expect(rows).toHaveLength(0);
  });
});

describe('writeObservation', () => {
  it('does not replace a newer observation with an older one', async () => {
    const { ownerUserId } = await fixture();
    const node = `PR_${crypto.randomUUID()}`;
    const newer = new Date('2026-12-11T10:00:00Z');
    const older = new Date('2026-12-11T09:00:00Z');

    const stored = await tenantDb.runAs(ownerUserId, (tx) =>
      inSystemLane(tx, async () => {
        const base = {
          credentialKey: 'installation',
          prNodeId: node,
          url: 'https://github.com/usestead/stead/pull/7',
          nextPollAt: newer,
        };

        await writeObservation(tx, {
          ...base,
          snapshot: { ...snapshotFor(node), head: 'new' },
          observedAt: newer,
        });
        await writeObservation(tx, {
          ...base,
          snapshot: { ...snapshotFor(node), head: 'old' },
          observedAt: older,
        });

        return tx
          .select()
          .from(githubPullRequestObservations)
          .where(eq(githubPullRequestObservations.prNodeId, node));
      }),
    );

    expect(stored).toHaveLength(1);
    expect(stored[0]?.snapshot).toMatchObject({ head: 'new' });
    expect(stored[0]?.observedAt).toEqual(newer);
  });
});
