import { HttpException } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres, { type Sql } from 'postgres';

import { ChatsRepository } from '../../chats/chats-repository';
import { chats, chatSchedules, users } from '../../db/schema';
import { TenantDbService } from '../../db/tenant-db.service';
import { startMigratedPostgres } from '../../testing/migrated-postgres';
import { ChatScheduleStore } from '../chat-schedule-store';
import { SchedulesService } from './schedules.service';

let container: Awaited<ReturnType<typeof startMigratedPostgres>>;
let client: Sql;
let tenantDb: TenantDbService;
let service: SchedulesService;

beforeAll(async () => {
  container = await startMigratedPostgres();
  client = postgres(container.url, { max: 4 });
  tenantDb = new TenantDbService(drizzle({ client }));
  service = new SchedulesService(tenantDb);
}, 300_000);

afterAll(async () => {
  await client.end();
  await container.stop();
});

const DAY = 24 * 3_600_000;
const DAILY = { cron: '0 8 * * *', at: null };
const ONCE = { cron: null, at: '2020-01-01T08:00' };
const ago = (days: number) => new Date(Date.now() - days * DAY);

async function newOwner() {
  const id = crypto.randomUUID();
  await tenantDb.runAs(id, (tx) => tx.insert(users).values({ id }));

  return id;
}

const newChat = async (ownerUserId: string, title: string | null = 'Work') =>
  (
    await tenantDb.runAs(ownerUserId, (tx) =>
      new ChatsRepository(tx).create({
        ownerUserId,
        ...(title !== null && { title }),
      }),
    )
  ).id;

type State = Partial<typeof chatSchedules.$inferInsert>;

/** A schedule in the state that a test needs. */
async function add(
  scope: { ownerUserId: string; chatId: string },
  { at = null, cron = '0 8 * * *', ...state }: State = {},
) {
  return tenantDb.runAs(scope.ownerUserId, async (tx) => {
    const added = await new ChatScheduleStore(tx).add(scope, {
      ...(at === null ? { at, cron: cron ?? '' } : { at, cron: null }),
      title: `T-${crypto.randomUUID()}`,
      prompt: 'Summarize my open pull requests.',
      timeZone: 'Europe/Madrid',
      nextAt: ago(1),
    });

    if (!('schedule' in added)) throw new Error(added.status);

    const [schedule] = await tx
      .update(chatSchedules)
      .set({ title: added.schedule.title, ...state })
      .where(eq(chatSchedules.id, added.schedule.id))
      .returning();

    return schedule;
  });
}

async function setup(state: State = {}) {
  const ownerUserId = await newOwner();
  const chatId = await newChat(ownerUserId);
  const schedule = await add({ ownerUserId, chatId }, state);

  const stored = () =>
    tenantDb.runAs(ownerUserId, (tx) =>
      new ChatScheduleStore(tx).findById(schedule.id, ownerUserId),
    );

  const archive = () =>
    tenantDb.runAs(ownerUserId, (tx) =>
      tx
        .update(chats)
        .set({ archivedAt: new Date() })
        .where(eq(chats.id, chatId)),
    );

  return { ownerUserId, chatId, schedule, stored, archive };
}

/** What the API answers for a refused call. */
async function refusal(call: Promise<unknown>) {
  const refused: unknown = await call.catch((error: unknown) => error);

  if (!(refused instanceof HttpException)) throw new Error('not refused');

  return { status: refused.getStatus(), body: refused.getResponse() };
}

const SCHEDULE_NOT_FOUND = {
  status: 404,
  body: {
    statusCode: 404,
    message: 'Schedule not found',
    error: 'Not Found',
  },
};

describe('listing', () => {
  it('lists the schedules of one Chat by number, with every field', async () => {
    const { ownerUserId, chatId, schedule } = await setup();
    const second = await add({ ownerUserId, chatId }, ONCE);
    await add({ ownerUserId, chatId: await newChat(ownerUserId) });

    expect(await service.listOfChat(chatId, ownerUserId)).toEqual([
      {
        id: schedule.id,
        number: 1,
        chatId,
        title: schedule.title,
        prompt: 'Summarize my open pull requests.',
        at: null,
        cron: '0 8 * * *',
        timeZone: 'Europe/Madrid',
        nextAt: schedule.nextAt,
        pausedAt: null,
        problem: null,
      },
      expect.objectContaining({
        id: second.id,
        number: 2,
        at: '2020-01-01T08:00',
        cron: null,
      }),
    ]);
  });

  it('lists every schedule of the owner with its Chat, the next first', async () => {
    const { ownerUserId, chatId, schedule } = await setup({ nextAt: ago(1) });
    const untitled = await newChat(ownerUserId, null);

    const sooner = await add(
      { ownerUserId, chatId: untitled },
      { nextAt: ago(2), problem: 'no_model', problemAt: ago(0) },
    );

    await setup();

    expect(await service.listOwned(ownerUserId)).toEqual([
      expect.objectContaining({
        id: sooner.id,
        chatId: untitled,
        chatTitle: null,
        problem: 'no_model',
      }),
      expect.objectContaining({
        id: schedule.id,
        chatId,
        chatTitle: 'Work',
        number: 1,
      }),
    ]);
  });

  it('finds no Chat of another owner, and lists none of their schedules', async () => {
    const { chatId } = await setup();
    const stranger = await newOwner();

    expect(await refusal(service.listOfChat(chatId, stranger))).toMatchObject({
      status: 404,
      body: { message: 'Chat not found' },
    });
    expect(await service.listOwned(stranger)).toEqual([]);
  });
});

describe('pause', () => {
  it('pauses, and a second pause keeps the time of the first', async () => {
    const { ownerUserId, schedule, stored } = await setup();
    const paused = await service.setPaused(schedule.id, ownerUserId, true);

    expect(paused).toMatchObject({ id: schedule.id, nextAt: schedule.nextAt });
    expect(paused.pausedAt).not.toBeNull();
    expect(await service.setPaused(schedule.id, ownerUserId, true)).toEqual(
      paused,
    );
    expect((await stored())?.pausedAt).toEqual(paused.pausedAt);
  });

  it('pauses in an archived Chat', async () => {
    const { ownerUserId, schedule, archive } = await setup();
    await archive();

    expect(
      (await service.setPaused(schedule.id, ownerUserId, true)).pausedAt,
    ).not.toBeNull();
  });
});

describe('resume', () => {
  it('goes on at the first planned time after now, without the problem', async () => {
    const { ownerUserId, schedule, stored } = await setup({
      ...DAILY,
      nextAt: ago(14),
      pausedAt: ago(14),
      problem: 'no_mode',
      problemAt: ago(14),
    });

    const resumed = await service.setPaused(schedule.id, ownerUserId, false);

    expect(resumed).toMatchObject({ pausedAt: null, problem: null });
    expect(resumed.nextAt.getTime()).toBeGreaterThan(Date.now());
    expect(resumed.nextAt.getTime()).toBeLessThan(Date.now() + 1.1 * DAY);
    expect(await stored()).toMatchObject({
      nextAt: resumed.nextAt,
      pausedAt: null,
      problem: null,
      problemAt: null,
    });
  });

  it('keeps a planned time that is still to come', async () => {
    const nextAt = new Date(Date.now() + DAY / 2);
    const { ownerUserId, schedule } = await setup({ nextAt, pausedAt: ago(1) });

    expect(
      (await service.setPaused(schedule.id, ownerUserId, false)).nextAt,
    ).toEqual(nextAt);
  });

  it('leaves a single time that passed, so that it is due at once', async () => {
    const { ownerUserId, schedule } = await setup({
      ...ONCE,
      nextAt: ago(3),
      pausedAt: ago(4),
    });

    expect(
      await service.setPaused(schedule.id, ownerUserId, false),
    ).toMatchObject({ nextAt: schedule.nextAt, pausedAt: null });
  });

  it('keeps the pause when the expression has no next time', async () => {
    const { ownerUserId, schedule, stored } = await setup({
      cron: '0 8 30 2 *',
      pausedAt: ago(1),
    });

    await expect(
      service.setPaused(schedule.id, ownerUserId, false),
    ).rejects.toThrow('The schedule has no next time.');
    expect(await stored()).toEqual(schedule);
  });

  it('changes nothing for an active schedule', async () => {
    const { ownerUserId, schedule, stored } = await setup({
      problem: 'no_model',
      problemAt: ago(0),
    });

    expect(
      await service.setPaused(schedule.id, ownerUserId, false),
    ).toMatchObject({ nextAt: schedule.nextAt, problem: 'no_model' });
    expect(await stored()).toEqual(schedule);
  });

  it('refuses an archived Chat, and the schedule stays paused', async () => {
    const { ownerUserId, schedule, stored, archive } = await setup({
      pausedAt: ago(1),
    });

    await archive();

    expect(
      await refusal(service.setPaused(schedule.id, ownerUserId, false)),
    ).toEqual({
      status: 409,
      body: {
        statusCode: 409,
        message:
          'A schedule cannot resume in an archived Chat. Unarchive the Chat first.',
        code: 'archived',
      },
    });
    expect(await stored()).toEqual(schedule);
  });
});

describe('remove', () => {
  it('removes one schedule, also in an archived Chat', async () => {
    const { ownerUserId, chatId, schedule, archive } = await setup();
    const other = await add({ ownerUserId, chatId });
    await archive();
    await service.remove(schedule.id, ownerUserId);

    expect(await service.listOfChat(chatId, ownerUserId)).toEqual([
      expect.objectContaining({ id: other.id }),
    ]);
    expect(await refusal(service.remove(schedule.id, ownerUserId))).toEqual(
      SCHEDULE_NOT_FOUND,
    );
  });
});

describe('ownership and locks', () => {
  it('answers another owner as for a schedule that does not exist', async () => {
    const { schedule, stored } = await setup();
    const stranger = await newOwner();

    for (const id of [schedule.id, crypto.randomUUID()]) {
      expect(await refusal(service.setPaused(id, stranger, true))).toEqual(
        SCHEDULE_NOT_FOUND,
      );
      expect(await refusal(service.remove(id, stranger))).toEqual(
        SCHEDULE_NOT_FOUND,
      );
    }

    expect(await stored()).toEqual(schedule);
  });

  it('waits for the Chat lock, and then reads the schedule again', async () => {
    const { ownerUserId, chatId, schedule } = await setup();
    const locked = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();

    // Another writer holds the Chat and ends the schedule.
    const holder = tenantDb.runAs(ownerUserId, async (tx) => {
      await new ChatsRepository(tx).lock(chatId, ownerUserId);
      locked.resolve();
      await release.promise;
      await new ChatScheduleStore(tx).removeById(schedule.id, ownerUserId);
    });

    await locked.promise;
    const pause = refusal(service.setPaused(schedule.id, ownerUserId, true));

    await vi.waitFor(async () => {
      const [{ waiting }] = await client<[{ waiting: number }]>`
        select count(*)::int as waiting from pg_stat_activity
        where datname = current_database() and wait_event_type = 'Lock'`;

      expect(waiting).toBe(1);
    });
    release.resolve();
    await holder;

    expect(await pause).toEqual(SCHEDULE_NOT_FOUND);
  });
});
