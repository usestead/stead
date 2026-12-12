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
import { startMigratedPostgres } from '../../testing/migrated-postgres';
import { TenantDbService, type Db } from '../../db/tenant-db.service';
import { MAX_MONITORS_PER_CHAT } from '../../runs/monitor-store';
import { projectionSchema, toSnapshot } from './snapshot';
import { pullRequestNode } from '../../testing/github-pull-request-api';
import { GithubMonitorStore, inSystemLane, writeObservation } from './store';

let postgresContainer: Awaited<ReturnType<typeof startMigratedPostgres>>;
let client: Sql;
let tenantDb: TenantDbService;
const owners: Array<string> = [];

beforeAll(async () => {
  postgresContainer = await startMigratedPostgres();
  client = postgres(postgresContainer.url, { max: 3 });
  tenantDb = new TenantDbService(drizzle({ client }));
}, 300_000);

afterAll(async () => {
  for (const id of owners)
    await tenantDb.runAs(id, (tx) => tx.delete(users).where(eq(users.id, id)));

  await client.end();
  await postgresContainer.stop();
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
    readAt: new Date(),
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

  it('keeps the shared observation and its undisclosed items when another monitor arms', async () => {
    const { ownerUserId, chatId } = await fixture();

    const otherChatId = await tenantDb.runAs(ownerUserId, async (tx) => {
      const chat = await new ChatsRepository(tx).create({
        ownerUserId,
        title: 'Second watcher',
      });

      return chat.id;
    });

    const node = `PR_${crypto.randomUUID()}`;

    const polled = {
      ...snapshotFor(node),
      head: 'polled',
      changedAt: '2026-12-11T09:00:00.000Z',
      items: [
        {
          id: 'PRR_1',
          kind: 'review' as const,
          author: 'reviewer',
          url: 'https://github.com/usestead/stead/pull/7#pullrequestreview-1',
          at: '2026-12-11T09:00:00Z',
        },
      ],
    };

    await tenantDb.runAs(ownerUserId, (tx) =>
      arm(tx, ownerUserId, chatId, node),
    );
    await tenantDb.runAs(ownerUserId, (tx) =>
      inSystemLane(tx, () =>
        writeObservation(tx, {
          credentialKey: 'installation',
          prNodeId: node,
          url: polled.url,
          snapshot: polled,
          observedAt: new Date(),
          nextPollAt: new Date(),
        }),
      ),
    );

    const [stored] = await tenantDb.runAs(ownerUserId, async (tx) => {
      await arm(tx, ownerUserId, otherChatId, node);

      return inSystemLane(tx, () =>
        tx
          .select()
          .from(githubPullRequestObservations)
          .where(eq(githubPullRequestObservations.prNodeId, node)),
      );
    });

    expect(stored?.snapshot).toEqual(polled);
  });

  it('makes a closed observation pollable again when a reopened pull request is armed, keeping its items', async () => {
    const { ownerUserId, chatId } = await fixture();

    const otherChatId = await tenantDb.runAs(ownerUserId, async (tx) => {
      const chat = await new ChatsRepository(tx).create({
        ownerUserId,
        title: 'After the reopen',
      });

      return chat.id;
    });

    const node = `PR_${crypto.randomUUID()}`;

    const item = {
      id: 'IC_1',
      kind: 'comment' as const,
      author: 'reviewer',
      url: 'https://github.com/usestead/stead/pull/7#issuecomment-1',
      at: '2026-12-11T09:00:00Z',
    };

    const later = new Date(Date.now() + 3_600_000);

    await tenantDb.runAs(ownerUserId, (tx) =>
      arm(tx, ownerUserId, chatId, node),
    );
    await tenantDb.runAs(ownerUserId, (tx) =>
      inSystemLane(tx, () =>
        writeObservation(tx, {
          credentialKey: 'installation',
          prNodeId: node,
          url: snapshotFor(node).url,
          snapshot: { ...snapshotFor(node), state: 'CLOSED', items: [item] },
          observedAt: new Date(),
          nextPollAt: later,
        }),
      ),
    );

    const [stored] = await tenantDb.runAs(ownerUserId, async (tx) => {
      await arm(tx, ownerUserId, otherChatId, node);

      return inSystemLane(tx, () =>
        tx
          .select()
          .from(githubPullRequestObservations)
          .where(eq(githubPullRequestObservations.prNodeId, node)),
      );
    });

    expect(stored?.snapshot).toMatchObject({ state: 'OPEN', items: [item] });
    expect(stored?.nextPollAt.getTime()).toBeLessThan(later.getTime());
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

    expect(results.filter((state) => state === 'armed')).toHaveLength(8);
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

describe('GitHub pull request lane and lifecycle', () => {
  it('closes the system lane again after its operation', async () => {
    const { ownerUserId, chatId } = await fixture();

    const seen = await tenantDb.runAs(ownerUserId, async (tx) => {
      await arm(tx, ownerUserId, chatId, `PR_${crypto.randomUUID()}`);

      const inside = await inSystemLane(tx, () =>
        tx.select().from(githubPullRequestLeases),
      );

      return {
        inside,
        after: await tx.select().from(githubPullRequestLeases),
      };
    });

    expect(seen.inside.length).toBeGreaterThan(0);
    expect(seen.after).toEqual([]);
  });

  it('replaces an older observation and clears its failure', async () => {
    const { ownerUserId } = await fixture();
    const node = `PR_${crypto.randomUUID()}`;
    const older = new Date('2026-12-11T09:00:00Z');
    const newer = new Date('2026-12-11T10:00:00Z');

    const [stored] = await tenantDb.runAs(ownerUserId, (tx) =>
      inSystemLane(tx, async () => {
        const base = {
          credentialKey: 'installation',
          prNodeId: node,
          url: 'https://github.com/usestead/stead/pull/7',
        };

        await writeObservation(tx, {
          ...base,
          snapshot: { ...snapshotFor(node), head: 'old' },
          observedAt: older,
          nextPollAt: older,
          failureReason: 'transient',
          failureSince: older,
        });
        await writeObservation(tx, {
          ...base,
          snapshot: { ...snapshotFor(node), head: 'new' },
          observedAt: newer,
          nextPollAt: newer,
        });

        return tx
          .select()
          .from(githubPullRequestObservations)
          .where(eq(githubPullRequestObservations.prNodeId, node));
      }),
    );

    expect(stored?.snapshot).toMatchObject({ head: 'new' });
    expect(stored?.nextPollAt).toEqual(newer);
    expect(stored?.failureReason).toBeNull();
    expect(stored?.failureSince).toBeNull();
  });

  it('deletes the lease of a stopped monitor and keeps the lease of a live one', async () => {
    const { ownerUserId, chatId } = await fixture();
    const kept = `PR_${crypto.randomUUID()}`;
    const stopped = `PR_${crypto.randomUUID()}`;

    const leaseNodes = await tenantDb.runAs(ownerUserId, async (tx) => {
      await arm(tx, ownerUserId, chatId, kept);

      const armed = await arm(tx, ownerUserId, chatId, stopped);

      if (armed.state !== 'armed') throw new Error('The monitor did not arm.');

      const store = new GithubMonitorStore(tx);

      await store.stop(
        { id: armed.monitor.id, chatId, ownerUserId },
        'stopped',
      );

      return inSystemLane(tx, async () =>
        (await tx.select().from(githubPullRequestLeases))
          .map(({ prNodeId }) => prNodeId)
          .filter((node) => node === kept || node === stopped),
      );
    });

    expect(leaseNodes).toEqual([kept]);
  });

  it('drops the pending changes of a withdrawn batch', async () => {
    const { ownerUserId, chatId } = await fixture();

    const pending = await tenantDb.runAs(ownerUserId, async (tx) => {
      const armed = await arm(
        tx,
        ownerUserId,
        chatId,
        `PR_${crypto.randomUUID()}`,
      );

      if (armed.state !== 'armed') throw new Error('The monitor did not arm.');

      await tx
        .update(githubPullRequestMonitors)
        .set({ pending: [{ kind: 'comment' }] })
        .where(eq(githubPullRequestMonitors.monitorId, armed.monitor.id));
      await new GithubMonitorStore(tx).clearPending(armed.monitor.id);

      const [detail] = await tx
        .select()
        .from(githubPullRequestMonitors)
        .where(eq(githubPullRequestMonitors.monitorId, armed.monitor.id));

      return detail?.pending;
    });

    expect(pending).toEqual([]);
  });

  it('finds no monitor for no ids, and returns monitors in the order asked', async () => {
    const { ownerUserId, chatId } = await fixture();

    const found = await tenantDb.runAs(ownerUserId, async (tx) => {
      const first = await arm(
        tx,
        ownerUserId,
        chatId,
        `PR_${crypto.randomUUID()}`,
      );

      const second = await arm(
        tx,
        ownerUserId,
        chatId,
        `PR_${crypto.randomUUID()}`,
      );

      if (first.state !== 'armed' || second.state !== 'armed')
        throw new Error('The monitors did not arm.');

      const store = new GithubMonitorStore(tx);

      return {
        none: await store.byIds([]),
        ordered: (await store.byIds([second.monitor.id, first.monitor.id])).map(
          ({ id }) => id,
        ),
        expected: [second.monitor.id, first.monitor.id],
      };
    });

    expect(found.none).toEqual([]);
    expect(found.ordered).toEqual(found.expected);
  });
});
