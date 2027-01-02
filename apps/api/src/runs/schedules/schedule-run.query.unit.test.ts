import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres, { type Sql } from 'postgres';

import { ChatDeliveriesRepository } from '../../chats/chat-deliveries.repository';
import { ChatsRepository } from '../../chats/chats-repository';
import { MessagesRepository } from '../../chats/messages-repository';
import { chats, chatSchedules, runs, users } from '../../db/schema';
import type { PermissionMode } from '../../db/schema/permission-mode';
import { pgErrorCode } from '../../db/pg-error';
import { TenantDbService, type Db } from '../../db/tenant-db.service';
import { BUILT_IN_DEFAULTS } from '../../instance-config/stead-config-defaults';
import { startMigratedPostgres } from '../../testing/migrated-postgres';
import { asDouble } from '../../testing/support';
import type { ResolvedSendSettings } from '../../models/models.service';
import type { JobNoticeRunService } from '../job-notice-run.service';
import { RunEventsRepository, RunsRepository } from '../runs-repository';
import { ScheduleRunService } from './schedule-run.service';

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

type HostRuns = Pick<
  JobNoticeRunService,
  'createHostRun' | 'resolveStoredRunSettings' | 'dispatchHostRun'
>;

async function setup({
  accepted = 'default',
  enabled = ['default', 'read-only', 'bypass'],
}: {
  accepted?: PermissionMode | null;
  enabled?: Array<PermissionMode>;
} = {}) {
  const userId = crypto.randomUUID();
  const as = <T>(work: (tx: Db) => Promise<T>) => tenantDb.runAs(userId, work);

  const { chatId, id, live } = await as(async (tx) => {
    await tx.insert(users).values({ id: userId });

    const chat = await new ChatsRepository(tx).create({
      ownerUserId: userId,
      title: 'Work',
    });

    const message = await new MessagesRepository(tx).create({
      chatId: chat.id,
      role: 'user',
      senderUserId: userId,
      parts: [],
    });

    const run = await new RunsRepository(tx).create({
      chatId: chat.id,
      messageId: message.id,
      userId,
      modelId: 'm',
      permissionMode: accepted ?? 'default',
      origin: accepted === null ? 'agent' : 'owner',
    });

    await new RunEventsRepository(tx).append(run.id, 'run.created', {
      messageId: message.id,
    });
    await tx
      .update(runs)
      .set({ status: 'completed', finishedAt: new Date() })
      .where(eq(runs.id, run.id));

    const [schedule] = await tx
      .insert(chatSchedules)
      .values({
        chatId: chat.id,
        ownerUserId: userId,
        seq: 1,
        title: 'Pull requests',
        prompt: 'Summarize them.',
        cron: '0 8 * * *',
        timeZone: 'Europe/Madrid',
        nextAt: new Date('2026-01-05T07:00:00Z'),
      })
      .returning();

    return { chatId: chat.id, id: schedule.id, live: run.id };
  });

  const resolved = asDouble<ResolvedSendSettings>({ modelId: 'm' });

  const hostRuns = {
    resolveStoredRunSettings: vi
      .fn<HostRuns['resolveStoredRunSettings']>()
      .mockReturnValue(resolved),
    createHostRun: vi.fn<HostRuns['createHostRun']>().mockResolvedValue({
      runId: 'run-2',
      chatId,
      userId,
      modelId: 'm',
      userMessage: { id: 'message-2', seq: 2, parts: [] },
    }),
    dispatchHostRun: vi
      .fn<HostRuns['dispatchHostRun']>()
      .mockResolvedValue(undefined),
  };

  const deliver = vi
    .spyOn(ChatDeliveriesRepository.prototype, 'deliverPendingJobNotices')
    .mockResolvedValue(undefined);

  const service = new ScheduleRunService(tenantDb, hostRuns, {
    config: {
      ...BUILT_IN_DEFAULTS,
      tools: { ...BUILT_IN_DEFAULTS.tools, permissionModes: enabled },
    },
  });

  return {
    as,
    userId,
    chatId,
    id,
    live,
    resolved,
    hostRuns,
    deliver,
    fire: (ownerUserId = userId) =>
      service.fire({ scheduleId: id, ownerUserId }),
    set: (values: Partial<typeof chatSchedules.$inferInsert>) =>
      as((tx) =>
        tx.update(chatSchedules).set(values).where(eq(chatSchedules.id, id)),
      ),
    row: async () =>
      (
        await as((tx) =>
          tx.select().from(chatSchedules).where(eq(chatSchedules.id, id)),
        )
      )[0],
  };
}

type Setup = Awaited<ReturnType<typeof setup>>;

afterEach(() => vi.restoreAllMocks());

const expectNoRun = (t: Setup) =>
  expect(t.hostRuns.createHostRun).not.toHaveBeenCalled();

describe('ScheduleRunService', () => {
  it('starts a schedule Run with the item, the notices, and the next time', async () => {
    const t = await setup({ accepted: 'bypass' });
    await t.fire();

    expect(t.hostRuns.resolveStoredRunSettings).toHaveBeenCalledWith(
      'default',
      null,
      expect.any(Date),
    );

    const [, owner, resolved, start] =
      t.hostRuns.createHostRun.mock.calls[0] ?? [];

    expect(owner).toEqual({ chatId: t.chatId, ownerUserId: t.userId });
    expect(resolved).toBe(t.resolved);
    expect(start?.origin).toBe('schedule');
    const [part] = start?.parts?.('3c1f9a2e-8b4d-4e6a-9f10-2d7c5b8e1a43') ?? [];
    expect(part).toMatchObject({
      data: {
        producer: 'schedule',
        payload: { number: 1, plannedAt: '2026-01-05T07:00:00.000Z' },
      },
    });
    expect(JSON.stringify(part)).toContain('Next time: ');
    expect(t.deliver).toHaveBeenCalledWith(t.chatId, t.userId, {
      messageId: 'message-2',
      runId: 'run-2',
    });
    expect(t.hostRuns.dispatchHostRun).toHaveBeenCalledOnce();
    expect((await t.row())?.nextAt.getTime()).toBeGreaterThan(Date.now());
  });

  it('keeps the schedule due when the Run cannot be stored', async () => {
    const t = await setup();
    t.hostRuns.dispatchHostRun.mockRejectedValue(new Error('queue is down'));
    await expect(t.fire()).rejects.toThrow('queue is down');
    expect((await t.row())?.nextAt).toEqual(new Date('2026-01-05T07:00:00Z'));
  });

  it('removes a schedule with one time', async () => {
    const t = await setup();
    await t.set({ cron: null, at: '2026-01-05T08:00' });
    await t.fire();
    expect(t.hostRuns.dispatchHostRun).toHaveBeenCalledOnce();
    expect(await t.row()).toBeUndefined();
  });

  it.each([
    ['read-only', ['default', 'read-only'], 'read-only'],
    ['default', ['default', 'read-only'], 'default'],
    ['default', ['read-only', 'bypass'], 'read-only'],
  ] as const)(
    'takes the mode for %s accepted and %j enabled',
    async (accepted, enabled, mode) => {
      const t = await setup({ accepted, enabled: [...enabled] });
      await t.fire();
      expect(t.hostRuns.resolveStoredRunSettings.mock.calls[0]?.[0]).toBe(mode);
    },
  );

  it.each([
    ['no owner Run', { accepted: null }],
    [
      'no enabled mode',
      { accepted: 'read-only' as const, enabled: ['default' as const] },
    ],
  ])('names the problem with %s', async (_name, state) => {
    const t = await setup(state);
    await t.fire();
    expectNoRun(t);
    expect(await t.row()).toMatchObject({
      problem: 'no_mode',
      nextAt: new Date('2026-01-05T07:00:00Z'),
    });
  });

  it('names the problem without a model', async () => {
    const t = await setup();
    t.hostRuns.resolveStoredRunSettings.mockReturnValue(undefined);
    await t.fire();
    expectNoRun(t);
    expect(await t.row()).toMatchObject({ problem: 'no_model' });
  });

  it('starts nothing for a live Run, a pause, or a time to come', async () => {
    const t = await setup();

    const status = (value: 'awaiting_quota' | 'completed') =>
      t.as((tx) =>
        tx.update(runs).set({ status: value }).where(eq(runs.id, t.live)),
      );

    await status('awaiting_quota');
    await t.fire();
    await status('completed');
    await t.set({ pausedAt: new Date() });
    await t.fire();
    await t.set({ pausedAt: null, nextAt: new Date(Date.now() + 60_000) });
    await t.fire();
    expectNoRun(t);
    expect(await t.row()).toMatchObject({ pausedAt: null, problem: null });
  });

  it('pauses in an archived Chat', async () => {
    const t = await setup();
    await t.as((tx) =>
      tx
        .update(chats)
        .set({ archivedAt: new Date() })
        .where(eq(chats.id, t.chatId)),
    );
    await t.fire();
    expectNoRun(t);
    expect((await t.row())?.pausedAt).toBeInstanceOf(Date);
  });

  it('does nothing for a schedule that is gone, or of another owner', async () => {
    const t = await setup();
    await t.fire(crypto.randomUUID());
    await t.as((tx) => tx.delete(chatSchedules));
    await t.fire();
    expectNoRun(t);
  });

  it('gives up on a held Chat after two seconds', async () => {
    const t = await setup();
    const started = Date.now();
    await t.as(async (tx) => {
      await new ChatsRepository(tx).lock(t.chatId, t.userId);
      await expect(t.fire()).rejects.toSatisfy(
        (error) => pgErrorCode(error) === '55P03',
      );
    });
    expect(Date.now() - started).toBeLessThan(10_000);
    expectNoRun(t);
  });
});

describe('stead_due_schedules', () => {
  const due = async (id: string) =>
    [
      ...(await tenantDb.runAsPublic((tx) =>
        tx.execute<{ schedule_id: string }>(
          sql`select schedule_id from stead_due_schedules()`,
          'objects',
        ),
      )),
    ].some((row) => row.schedule_id === id);

  it('finds a due schedule of an idle Chat, and leaves out each other one', async () => {
    const t = await setup();
    expect(await due(t.id)).toBe(true);

    await t.set({ pausedAt: new Date() });
    expect(await due(t.id)).toBe(false);
    await t.set({ pausedAt: null, nextAt: new Date(Date.now() + 60_000) });
    expect(await due(t.id)).toBe(false);
    await t.set({ nextAt: new Date(Date.now() - 1000) });
    expect(await due(t.id)).toBe(true);

    const problemAt = (minutes: number) =>
      t.set({
        problem: 'no_model',
        problemAt: new Date(Date.now() - minutes * 60_000),
      });

    await problemAt(14);
    expect(await due(t.id)).toBe(false);
    await problemAt(16);
    expect(await due(t.id)).toBe(true);

    for (const status of [
      'queued',
      'running_model',
      'awaiting_jobs',
      'awaiting_quota',
    ] as const) {
      await t.as((tx) =>
        tx.update(runs).set({ status }).where(eq(runs.id, t.live)),
      );
      expect([status, await due(t.id)]).toEqual([status, false]);
    }
  });
});
