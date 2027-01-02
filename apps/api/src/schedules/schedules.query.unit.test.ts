import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres, { type Sql } from 'postgres';

import { ChatsRepository } from '../chats/chats-repository';
import { MessagesRepository } from '../chats/messages-repository';
import {
  chatDeliveries,
  chats,
  chatSchedules,
  runs,
  users,
} from '../db/schema';
import { TenantDbService, bindOwnerRunner } from '../db/tenant-db.service';
import { RunEventsRepository, RunsRepository } from '../runs/runs-repository';
import { startMigratedPostgres } from '../testing/migrated-postgres';
import { compileToolPermissionMap } from '../tools/permissions';
import { runTool } from '../tools/runner';
import { type ToolContext } from '../tools/types';
import { ChatScheduleStore, nextScheduleTime } from './chat-schedule-store';
import { scheduleTool, unscheduleTool } from './tools/schedule-tools';

let container: Awaited<ReturnType<typeof startMigratedPostgres>>;
let client: Sql;
let tenantDb: TenantDbService;

beforeAll(async () => {
  container = await startMigratedPostgres();
  client = postgres(container.url, { max: 6 });
  tenantDb = new TenantDbService(drizzle({ client }));
}, 300_000);

afterAll(async () => {
  await client.end();
  await container.stop();
});

const DAILY = {
  title: 'Pull requests',
  prompt: 'Summarize my open pull requests.',
  cron: '0 8 * * *',
  timeZone: 'Europe/Madrid',
};

/** Who started the Run: a monitor wakes one of the origin `owner`. */
type Starter = 'owner' | 'monitor' | 'agent' | 'schedule';

async function newOwner() {
  const id = crypto.randomUUID();
  await tenantDb.runAs(id, (tx) => tx.insert(users).values({ id }));

  return id;
}

async function context(
  starter: Starter = 'owner',
  owner?: string,
): Promise<ToolContext & { runId: string }> {
  const userId = owner ?? (await newOwner());

  const { chat, run } = await tenantDb.runAs(userId, async (tx) => {
    const created = await new ChatsRepository(tx).create({
      ownerUserId: userId,
      title: 'Work',
    });

    const message = await new MessagesRepository(tx).create({
      chatId: created.id,
      role: 'user',
      senderUserId: starter === 'owner' ? userId : null,
      parts: [],
    });

    const stored = await new RunsRepository(tx).create({
      chatId: created.id,
      messageId: message.id,
      userId,
      modelId: 'm',
      origin: starter === 'monitor' ? 'owner' : starter,
    });

    await new RunEventsRepository(tx).append(stored.id, 'run.created', {
      messageId: message.id,
    });

    return { chat: created, run: stored };
  });

  return {
    ownerDb: bindOwnerRunner(tenantDb, userId),
    userId,
    chatId: chat.id,
    runId: run.id,
    configuredCredentials: [],
    permissionMode: 'read-only',
    permissionPolicy: compileToolPermissionMap(
      { schedule: { allow: true }, unschedule: { allow: true } },
      'schedules-test',
    ),
    jobSettings: {
      selector: 'm',
      permissionMode: 'default',
      origin: run.origin,
    },
  };
}

const schedule = (
  ctx: ToolContext,
  over: Partial<
    Record<'title' | 'prompt' | 'at' | 'cron' | 'timeZone', string>
  > = {},
) => runTool(scheduleTool, { ...DAILY, ...over }, ctx, 5);

const unschedule = (ctx: ToolContext, id: number) =>
  runTool(unscheduleTool, { id }, ctx, 5);

const rows = (ctx: ToolContext) =>
  ctx.ownerDb.run((tx) =>
    tx
      .select()
      .from(chatSchedules)
      .where(eq(chatSchedules.chatId, ctx.chatId))
      .orderBy(chatSchedules.seq),
  );

/** A message or a command of the owner that joined the Run. */
const deliver = (
  ctx: ToolContext & { runId: string },
  text: string,
  over: { producer?: 'owner' | 'job'; state?: 'delivered' | 'pending' } = {},
) =>
  ctx.ownerDb.run((tx) =>
    tx.insert(chatDeliveries).values({
      id: crypto.randomUUID(),
      chatId: ctx.chatId,
      ownerUserId: ctx.userId,
      producer: 'owner',
      mode: over.producer === 'job' ? 'notice' : 'steer',
      parts: [{ type: 'text', text }],
      settings: { permissionMode: 'default' },
      state: 'delivered',
      runId: over.state === 'pending' ? null : ctx.runId,
      ...over,
    }),
  );

describe('schedule', () => {
  it('stores a schedule and names it with every other one', async () => {
    const ctx = await context();
    const first = await schedule(ctx);
    const [row] = await rows(ctx);
    expect(row).toMatchObject({
      ...DAILY,
      at: null,
      seq: 1,
      pausedAt: null,
      problem: null,
      ownerUserId: ctx.userId,
    });
    expect(row.nextAt.getTime()).toBeGreaterThan(Date.now());

    const next: unknown = expect.stringMatching(
      /^\d{4}-\d{2}-\d{2} 08:00\+0[12]:00 \[Europe\/Madrid\]$/u,
    );

    expect(first).toEqual({
      status: 'success',
      schedule: { id: 1, title: 'Pull requests', next },
      schedules: [{ id: 1, title: 'Pull requests', next }],
    });

    const second = await schedule(ctx, { title: ' Second ' });
    expect(second).toMatchObject({
      schedule: { id: 2, title: 'Second' },
      schedules: [{ id: 1 }, { id: 2 }],
    });
  });

  it('uses the zone of the installation when the call names none', async () => {
    const ctx = await context();
    const { timeZone: _, ...rest } = DAILY;
    await runTool(scheduleTool, rest, ctx, 5);

    expect(await rows(ctx)).toMatchObject([
      { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone },
    ]);
  });

  it('makes no second one for the same call, and one for each difference', async () => {
    const ctx = await context();
    await schedule(ctx);
    expect(await schedule(ctx)).toMatchObject({ schedule: { id: 1 } });
    expect(await rows(ctx)).toHaveLength(1);

    await schedule(ctx, { title: 'Other' });
    await schedule(ctx, { prompt: 'Other' });
    await schedule(ctx, { cron: '0 9 * * *' });
    await schedule(ctx, { timeZone: 'Europe/Berlin' });
    expect(await rows(ctx)).toHaveLength(5);

    const at = `${new Date().getFullYear() + 1}-01-01T08:00`;
    const { cron: _, ...once } = DAILY;
    await runTool(scheduleTool, { ...once, at }, ctx, 5);
    await runTool(scheduleTool, { ...once, at }, ctx, 5);
    expect(await rows(ctx)).toHaveLength(6);
    expect((await rows(ctx)).at(-1)).toMatchObject({ at, cron: null });
  });

  it.each([
    [{ cron: 'daily' }, 'invalid_time', 'Give exactly one of `at` and `cron`.'],
    [{ at: '2020-01-01T08:00' }, 'invalid_time', 'Give exactly one'],
    [{ timeZone: 'Mars/Base' }, 'invalid_time_zone', '`timeZone` must be'],
    [{ cron: '*/5 * * * *' }, 'too_frequent', 'at least 15 minutes apart'],
  ])('refuses %j with %s', async (over, type, message) => {
    const ctx = await context();
    const result = await schedule(ctx, over);
    expect(result).toMatchObject({ status: 'error', type });
    expect(result).toHaveProperty('message', expect.stringContaining(message));
    expect(await rows(ctx)).toEqual([]);
  });

  it.each([
    { title: '' },
    { title: 'x'.repeat(81) },
    { prompt: ' ' },
    { prompt: 'x'.repeat(4001) },
  ])('refuses a text of the wrong length', async (over) => {
    const ctx = await context();
    expect(await schedule(ctx, over)).toMatchObject({ status: 'error' });
    expect(await rows(ctx)).toEqual([]);
  });

  it('accepts the longest texts', async () => {
    const ctx = await context();
    expect(
      await schedule(ctx, { title: 'x'.repeat(80), prompt: 'x'.repeat(4000) }),
    ).toMatchObject({ status: 'success' });
  });

  it('refuses the eleventh schedule of a Chat, also for two calls at once', async () => {
    const ctx = await context();

    for (let i = 0; i < 9; i += 1) await schedule(ctx, { title: `T${i}` });

    const outcomes = await Promise.all([
      schedule(ctx, { title: 'A' }),
      schedule(ctx, { title: 'B' }),
    ]);

    expect(outcomes.map(({ status }) => status).sort()).toEqual([
      'error',
      'success',
    ]);
    expect(outcomes).toContainEqual(expect.objectContaining({ type: 'limit' }));
    expect(await rows(ctx)).toHaveLength(10);
    // A schedule that exists is no new one.
    expect(await schedule(ctx, { title: 'T0' })).toMatchObject({
      status: 'success',
    });
  });

  it('refuses the schedule 51 of an owner, also from two Chats at once', async () => {
    const owner = await newOwner();

    for (let chat = 0; chat < 5; chat += 1) {
      const ctx = await context('owner', owner);

      for (let i = 0; i < (chat === 4 ? 9 : 10); i += 1)
        await schedule(ctx, { title: `T${i}` });
    }

    const [a, b] = [
      await context('owner', owner),
      await context('owner', owner),
    ];

    const outcomes = await Promise.all([schedule(a), schedule(b)]);
    expect(outcomes.map(({ status }) => status).sort()).toEqual([
      'error',
      'success',
    ]);

    // Another owner has a count of their own.
    expect(await schedule(await context())).toMatchObject({
      status: 'success',
    });
  });

  it('refuses an archived Chat', async () => {
    const ctx = await context();
    await ctx.ownerDb.run((tx) =>
      tx
        .update(chats)
        .set({ archivedAt: new Date() })
        .where(eq(chats.id, ctx.chatId)),
    );
    expect(await schedule(ctx)).toMatchObject({ type: 'archived' });
  });

  it('reports a Chat that is gone', async () => {
    const ctx = { ...(await context()), chatId: crypto.randomUUID() };
    expect(await schedule(ctx)).toMatchObject({ type: 'not_found' });
  });

  it.each(['agent', 'schedule', 'monitor'] as const)(
    'refuses a Run that %s started until a message of the owner reached it',
    async (starter) => {
      const ctx = await context(starter);
      expect(await schedule(ctx)).toMatchObject({ type: 'not_allowed' });

      await deliver(ctx, '/compact');
      await deliver(ctx, 'job output', { producer: 'job' });
      await deliver(ctx, 'still waits', { state: 'pending' });
      expect(await schedule(ctx)).toMatchObject({ type: 'not_allowed' });
      expect(await rows(ctx)).toEqual([]);

      await deliver(ctx, 'do this at 9 from now on');
      expect(await schedule(ctx)).toMatchObject({ status: 'success' });
    },
  );

  it('accepts a follow-up of the owner on a turn that a schedule started', async () => {
    const ctx = await context('schedule');
    await ctx.ownerDb.run((tx) =>
      tx
        .update(runs)
        .set({ followUpAction: 'regenerate' })
        .where(eq(runs.id, ctx.runId)),
    );
    expect(await schedule(ctx)).toMatchObject({ status: 'success' });
  });

  it('accepts the Run of the owner after a host message joined it', async () => {
    const ctx = await context();
    await ctx.ownerDb.run(async (tx) => {
      const host = await new MessagesRepository(tx).create({
        chatId: ctx.chatId,
        role: 'user',
        senderUserId: null,
        parts: [],
      });

      await tx
        .update(runs)
        .set({ messageId: host.id })
        .where(eq(runs.id, ctx.runId));
    });
    expect(await schedule(ctx)).toMatchObject({ status: 'success' });
  });

  it('refuses a call outside a Run', async () => {
    const { runId: _, ...ctx } = await context();
    expect(await schedule(ctx)).toMatchObject({ type: 'not_allowed' });
  });
});

describe('unschedule', () => {
  it('removes one by its number, and never gives the number again', async () => {
    const ctx = await context('schedule');
    const owner = await context('owner', ctx.userId);
    const same = { ...owner, chatId: ctx.chatId };
    await schedule(same);
    await schedule(same, { title: 'Second' });

    expect(await unschedule(ctx, 1)).toEqual({
      status: 'success',
      removed: 1,
      schedules: [expect.objectContaining({ id: 2, title: 'Second' })],
    });
    expect(await unschedule(ctx, 2)).toMatchObject({ schedules: [] });
    expect(await schedule(same)).toMatchObject({ schedule: { id: 3 } });
  });

  it('lists the schedules for an unknown number', async () => {
    const ctx = await context();
    await schedule(ctx);
    await ctx.ownerDb.run((tx) =>
      tx.update(chatSchedules).set({ pausedAt: new Date() }),
    );

    expect(await unschedule(ctx, 0)).toEqual({
      status: 'error',
      type: 'not_found',
      message: 'This Chat has no schedule with that number.',
      schedules: [{ id: 1, title: 'Pull requests', paused: true }],
    });
  });

  it('reaches no schedule of another Chat or another owner', async () => {
    const ctx = await context();
    await schedule(ctx);
    const neighbour = await context('owner', ctx.userId);
    const stranger = { ...(await context()), chatId: ctx.chatId };

    for (const other of [neighbour, stranger])
      expect(await unschedule(other, 1)).toMatchObject({
        type: 'not_found',
        schedules: [],
      });

    expect(await rows(ctx)).toHaveLength(1);
  });
});

describe('ChatScheduleStore', () => {
  it('stores the next time and clears a problem, or ends the schedule', async () => {
    const ctx = await context();
    await schedule(ctx);
    const [row] = await rows(ctx);
    const at = new Date('2027-05-01T06:00:00Z');

    const store = <T>(work: (store: ChatScheduleStore) => Promise<T>) =>
      ctx.ownerDb.run((tx) => work(new ChatScheduleStore(tx)));

    await store((s) => s.setProblem(row.id, ctx.userId, 'no_model', at));
    expect(await rows(ctx)).toMatchObject([
      { problem: 'no_model', problemAt: at },
    ]);
    await store((s) => s.advance(row, at));
    expect(await rows(ctx)).toMatchObject([
      { nextAt: at, problem: null, problemAt: null },
    ]);
    await store((s) => s.pause(row.id, ctx.userId, at));
    expect(await store((s) => s.findById(row.id, ctx.userId))).toMatchObject({
      pausedAt: at,
    });
    await store((s) => s.advance(row, undefined));
    expect(await rows(ctx)).toEqual([]);
  });

  it('gives a next time only to an expression', () => {
    const nextAt = new Date('2027-01-04T07:00:00Z');
    const now = new Date('2027-01-06T12:00:00Z');
    const { cron, timeZone } = DAILY;
    expect(nextScheduleTime({ cron, timeZone, nextAt }, now)).toEqual(
      new Date('2027-01-07T07:00:00Z'),
    );
    expect(
      nextScheduleTime({ cron: null, timeZone, nextAt }, now),
    ).toBeUndefined();
    // An expression that no longer reads must not end its schedule.
    expect(() =>
      nextScheduleTime({ cron: 'broken', timeZone, nextAt }, now),
    ).toThrow('The schedule has no next time.');
  });
});
