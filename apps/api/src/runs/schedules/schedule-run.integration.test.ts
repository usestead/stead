/**
 * Schedules through the real queue and a Run worker (scheduled-runs): the model
 * makes one, its time comes, and a Run starts with nobody present.
 */

import { Logger } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';

import { ChatDeliveriesRepository } from '../../chats/chat-deliveries.repository';
import { toRunUserMessage } from '../../chats/chat-message-parts';
import { ChatsRepository } from '../../chats/chats-repository';
import { isContextItemPart } from '../../chats/context-item';
import { createRunForMessage } from '../../chats/run-creation';
import { CompactionService } from '../../compaction/compaction.service';
import { chats, chatSchedules, runs } from '../../db/schema';
import { settleBashJob } from '../../jobs/bash-registry/bash-job-store';
import {
  ChatJobsRepository,
  type JobSettlement,
} from '../../jobs/chat-jobs.repository';
import { ChatScheduleStore } from '../../schedules/chat-schedule-store';
import { newChatJob } from '../../testing/chat-job-rows';
import {
  answer,
  call,
  flatten,
  useSegmentsFixture,
  type SeededRun,
} from '../../testing/run-segments.test-fixture';
import { createUser } from '../../testing/worker-harness';
import { JobNoticeRunService } from '../job-notice-run.service';
import { RunWaitService } from '../run-wait.service';
import { RunEventsRepository, RunsRepository } from '../runs-repository';
import { ScheduleLookWorker } from './schedule-look.worker';
import { ScheduleRunService } from './schedule-run.service';

vi.setConfig({ testTimeout: 60_000 });

const HOUR = 3_600_000;

const DAILY = {
  title: 'Pull requests',
  prompt: 'Summarize my open pull requests.',
  cron: '0 8 * * *',
  timeZone: 'Europe/Madrid',
};

/** Above the threshold of the test, so each step boundary compacts. */
const REQUEST_USAGE = {
  inputTokens: {
    total: 60_000,
    noCache: 60_000,
    cacheRead: 0,
    cacheWrite: 0,
  },
  outputTokens: { total: 0, text: 0, reasoning: 0 },
};

describe('scheduled Runs', () => {
  const fx = useSegmentsFixture('schedule-run', {
    allowedTools: ['schedule', 'unschedule', 'monitor', 'bash', 'write'],
    permissionModes: ['default', 'read-only', 'bypass'],
  });

  const look = () => fx.harness.moduleRef.get(ScheduleLookWorker).look();

  const list = (chatId: string) =>
    fx.db((tx) =>
      new ChatScheduleStore(tx).list({ chatId, ownerUserId: fx.userId }),
    );

  const runsOf = (chatId: string) =>
    fx.db((tx) =>
      tx
        .select()
        .from(runs)
        .where(eq(runs.chatId, chatId))
        .orderBy(runs.createdAt),
    );

  /** A Chat with one completed Run of the owner, on a model of its own. */
  async function ownerChat(
    steps: Parameters<typeof fx.launch>[1] = [answer('Done')],
    permissionMode: 'default' | 'bypass' | 'read-only' = 'default',
  ): Promise<SeededRun> {
    const seeded = await fx.seed();
    await fx.db(async (tx) => {
      await tx
        .update(runs)
        .set({ permissionMode })
        .where(eq(runs.id, seeded.runId));
      await tx
        .update(chats)
        .set({
          modelSelection: {
            revision: 1,
            selector: seeded.modelId,
            effort: null,
          },
        })
        .where(eq(chats.id, seeded.chatId));
    });
    // As admission records it: the mode of this Run is what the owner accepted.
    await fx.db((tx) =>
      new RunEventsRepository(tx).append(seeded.runId, 'run.created', {
        messageId: seeded.userMessage.id,
      }),
    );
    await fx.launch(seeded, steps);
    expect((await fx.terminal(seeded.runId)).status).toBe('completed');

    return seeded;
  }

  const script = (
    { modelId }: SeededRun,
    steps: Parameters<typeof fx.launch>[1],
  ) => fx.harness.models.register(modelId, { kind: 'step-script', steps });

  async function add(chatId: string, over: { at?: string } = {}) {
    const { cron, ...rest } = DAILY;

    const added = await fx.db((tx) =>
      new ChatScheduleStore(tx).add(
        { chatId, ownerUserId: fx.userId },
        {
          ...rest,
          ...(over.at === undefined
            ? { at: null, cron }
            : { at: over.at, cron: null }),
          nextAt: new Date(Date.now() - HOUR),
        },
      ),
    );

    if (!('schedule' in added)) throw new Error(added.status);

    return added.schedule;
  }

  const setNext = (id: string, nextAt: Date) =>
    fx.db((tx) =>
      tx.update(chatSchedules).set({ nextAt }).where(eq(chatSchedules.id, id)),
    );

  /** A background job of the Run that settles now. */
  async function settleJob(
    { chatId, runId, modelId }: Pick<SeededRun, 'chatId' | 'runId' | 'modelId'>,
    settlement: JobSettlement,
    origin: 'owner' | 'schedule' = 'owner',
  ) {
    const job = await fx.db((tx) =>
      new ChatJobsRepository(tx).insert(
        newChatJob({
          chatId,
          ownerUserId: fx.userId,
          seq: 1,
          runId,
          settings: { selector: modelId, permissionMode: 'default', origin },
        }),
      ),
    );

    await settleBashJob(
      fx.harness.tenantDb,
      job,
      {
        output: {
          stdout: 'job output',
          stderr: '',
          truncated: false,
          truncatedStreams: { stdout: false, stderr: false },
        },
        settlement,
      },
      {
        maxBytes: 65_536,
        hostFiles: false,
        noticeRuns: fx.harness.moduleRef.get(JobNoticeRunService),
        wake: fx.harness.moduleRef.get(RunWaitService),
      },
    );
  }

  const refusals = async (runId: string) =>
    JSON.stringify(
      (await fx.events(runId)).filter(
        ({ eventType }) => eventType === 'tool.completed',
      ),
    ).match(/not_allowed/gu);

  const hostOf = async (chatId: string) => {
    const host = (await fx.messages(chatId)).find(
      ({ senderUserId, role }) => role === 'user' && senderUserId === null,
    );

    if (host === undefined) throw new Error('The Chat has no host message.');

    return host;
  };

  const producersOf = async (chatId: string) =>
    (await hostOf(chatId)).parts.flatMap((part) =>
      isContextItemPart(part) ? [part.data.producer] : [],
    );

  async function fired(chatId: string) {
    const scheduled = (await runsOf(chatId)).filter(
      ({ origin }) => origin === 'schedule',
    );

    for (const { id } of scheduled) await fx.terminal(id);

    return (await runsOf(chatId)).filter(({ origin }) => origin === 'schedule');
  }

  it('starts a Run with the instruction that the model stored, and keeps the next time', async () => {
    const chat = await ownerChat([
      call('c1', 'schedule', DAILY),
      answer('Scheduled'),
    ]);

    const [schedule] = await list(chat.chatId);
    expect(schedule).toMatchObject({ ...DAILY, seq: 1, at: null });
    expect(schedule.nextAt.getTime()).toBeGreaterThan(Date.now());

    // Not due yet.
    await look();
    expect(await fired(chat.chatId)).toEqual([]);

    const planned = new Date('2026-01-05T07:00:00Z');
    await setNext(schedule.id, planned);
    script(chat, [answer('Two are open.')]);
    const before = fx.harness.models.prompts.length;
    await look();

    expect(await fired(chat.chatId)).toMatchObject([
      { status: 'completed', permissionMode: 'default', kind: 'turn' },
    ]);
    expect((await fx.lines(chat.chatId)).at(-1)).toBe(
      'assistant:Two are open.',
    );
    const prompt = flatten(fx.harness.models.prompts[before]).join('\n');
    expect(prompt).toContain('Summarize my open pull requests.');
    expect(prompt).toContain(
      'Planned time: 2026-01-05 08:00+01:00 [Europe/Madrid]',
    );

    const [next] = await list(chat.chatId);
    expect(next.nextAt.getTime()).toBeGreaterThan(Date.now());
    await look();
    expect(await fired(chat.chatId)).toHaveLength(1);
  });

  it('fires one time for every time that passed, and names the first', async () => {
    const chat = await ownerChat();
    const schedule = await add(chat.chatId);
    await setNext(schedule.id, new Date('2026-01-05T07:00:00Z'));
    script(chat, [answer('Late')]);
    const before = fx.harness.models.prompts.length;
    await look();
    await look();

    expect(await fired(chat.chatId)).toHaveLength(1);
    expect(flatten(fx.harness.models.prompts[before]).join('\n')).toContain(
      'Planned time: 2026-01-05 08:00+01:00 [Europe/Madrid]',
    );
    const [next] = await list(chat.chatId);
    expect(next.nextAt.getTime()).toBeGreaterThan(Date.now());
  });

  it('removes a schedule with one time in the fire', async () => {
    const chat = await ownerChat();
    await add(chat.chatId, { at: '2026-01-05T08:00' });
    script(chat, [answer('Reminder')]);
    await look();

    expect(await fired(chat.chatId)).toHaveLength(1);
    expect(await list(chat.chatId)).toEqual([]);

    // Its number is not used again.
    expect(await add(chat.chatId)).toMatchObject({ seq: 2 });
  });

  it('starts one Run when two workers find the same schedule', async () => {
    const chat = await ownerChat();
    const { id } = await add(chat.chatId);
    script(chat, [answer('Once')]);
    const service = fx.harness.moduleRef.get(ScheduleRunService);
    const due = { scheduleId: id, ownerUserId: fx.userId };
    await Promise.all([service.fire(due), service.fire(due)]);

    expect(await fired(chat.chatId)).toHaveLength(1);
  });

  it('waits for a live Run, and two due schedules go one after the other', async () => {
    const chat = await ownerChat();
    await add(chat.chatId);
    await fx.db((tx) =>
      new ChatScheduleStore(tx).add(
        { chatId: chat.chatId, ownerUserId: fx.userId },
        {
          ...DAILY,
          title: 'Second',
          at: null,
          nextAt: new Date(Date.now() - 1000),
        },
      ),
    );
    script(chat, [answer('A'), answer('B')]);

    const live = await fx.db((tx) =>
      new RunsRepository(tx).create({
        chatId: chat.chatId,
        messageId: chat.userMessage.id,
        userId: fx.userId,
        modelId: chat.modelId,
      }),
    );

    await look();
    expect(await fired(chat.chatId)).toEqual([]);

    await fx.db((tx) =>
      new RunsRepository(tx).markFinished(live.id, fx.userId, 'cancelled', {}),
    );
    await look();
    expect(await fired(chat.chatId)).toHaveLength(1);
    script(chat, [answer('B')]);
    await look();
    expect(await fired(chat.chatId)).toHaveLength(2);
  });

  it.each([
    ['bypass', 'default'],
    ['read-only', 'read-only'],
  ] as const)(
    'runs with %s accepted as %s, and does not change what the owner accepted',
    async (accepted, mode) => {
      const chat = await ownerChat([answer('Done')], accepted);
      const { id } = await add(chat.chatId);
      script(chat, [answer('One'), answer('Two')]);
      await look();
      expect(await fired(chat.chatId)).toMatchObject([
        { permissionMode: mode },
      ]);

      await setNext(id, new Date(Date.now() - HOUR));
      script(chat, [answer('Two')]);
      await look();
      expect(await fired(chat.chatId)).toMatchObject([
        { permissionMode: mode },
        { permissionMode: mode },
      ]);
    },
  );

  it('goes on after a Run that failed', async () => {
    const chat = await ownerChat();
    const { id } = await add(chat.chatId);
    fx.harness.models.register(chat.modelId, {
      kind: 'provider-error',
    });
    await look();
    expect(await fired(chat.chatId)).toMatchObject([{ status: 'failed' }]);

    await setNext(id, new Date(Date.now() - HOUR));
    script(chat, [answer('Back')]);
    await look();
    expect(await fired(chat.chatId)).toMatchObject([
      { status: 'failed' },
      { status: 'completed' },
    ]);
  });

  it('says why it cannot start, waits, and starts when the reason is gone', async () => {
    const chat = await ownerChat();
    const { id } = await add(chat.chatId);
    await fx.db((tx) =>
      tx.update(runs).set({ origin: 'agent' }).where(eq(runs.id, chat.runId)),
    );
    await look();
    expect(await list(chat.chatId)).toMatchObject([{ problem: 'no_mode' }]);
    expect(await fired(chat.chatId)).toEqual([]);

    await fx.db((tx) =>
      tx.update(runs).set({ origin: 'owner' }).where(eq(runs.id, chat.runId)),
    );
    script(chat, [answer('Now')]);
    await look();
    expect(await fired(chat.chatId)).toEqual([]);

    await fx.db((tx) =>
      tx
        .update(chatSchedules)
        .set({ problemAt: sql`now() - interval '15 minutes'` })
        .where(eq(chatSchedules.id, id)),
    );
    await look();
    expect(await fired(chat.chatId)).toHaveLength(1);
    expect(await list(chat.chatId)).toMatchObject([
      { problem: null, problemAt: null },
    ]);
  });

  it('pauses in an archived Chat, and a paused schedule starts nothing', async () => {
    const chat = await ownerChat();
    await add(chat.chatId);

    const archive = (archivedAt: Date | null) =>
      fx.db((tx) =>
        tx.update(chats).set({ archivedAt }).where(eq(chats.id, chat.chatId)),
      );

    await archive(new Date());
    await look();
    const [paused] = await list(chat.chatId);
    expect(paused.pausedAt).not.toBeNull();

    await archive(null);
    await look();
    expect(await fired(chat.chatId)).toEqual([]);
  });

  it('starts nothing for a Chat that is gone', async () => {
    const chat = await ownerChat();
    const { id } = await add(chat.chatId);
    await fx.db((tx) => tx.delete(chats).where(eq(chats.id, chat.chatId)));
    await fx.harness.moduleRef
      .get(ScheduleRunService)
      .fire({ scheduleId: id, ownerUserId: fx.userId });
    expect(await list(chat.chatId)).toEqual([]);
  });

  it('starts the others when one fails or its Chat is held', async () => {
    const log = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});

    const held = await ownerChat();
    const free = await ownerChat();
    const first = await add(held.chatId);
    await setNext(first.id, new Date(Date.now() - 2 * HOUR));
    await add(free.chatId);
    script(free, [answer('Free')]);

    await fx.db(async (tx) => {
      await new ChatsRepository(tx).lock(held.chatId, fx.userId);
      await look();
    });

    expect(await fired(free.chatId)).toHaveLength(1);
    expect(await fired(held.chatId)).toEqual([]);
    expect(log.mock.calls.join('\n')).toContain(first.id);
    expect(log.mock.calls.join('\n')).not.toContain('Summarize');
    log.mockRestore();

    script(held, [answer('Then')]);
    await look();
    expect(await fired(held.chatId)).toHaveLength(1);
  });

  it('refuses each way to a Run of another origin, and a new schedule', async () => {
    const chat = await ownerChat();
    const other = await ownerChat();
    await add(chat.chatId);
    script(chat, [
      call('c1', 'monitor', {
        path: 'https://github.com/usestead/stead/pull/7',
      }),
      call('c2', 'write', { path: `chat://${other.chatId}`, content: 'Do it' }),
      call('c3', 'bash', { command: 'true', async: true, monitor: true }),
      call('c4', 'schedule', { ...DAILY, title: 'Another' }),
      call('c5', 'unschedule', { id: 1 }),
      answer('Finished'),
    ]);
    await look();
    const [run] = await fired(chat.chatId);

    expect(await refusals(run.id)).toHaveLength(4);
    expect(await list(chat.chatId)).toEqual([]);
    expect(await runsOf(other.chatId)).toHaveLength(1);
  });

  it('makes a schedule in a scheduled Run after a message of the owner reached it', async () => {
    const chat = await ownerChat();
    await add(chat.chatId);
    fx.harness.models.register(chat.modelId, {
      kind: 'step-script',
      steps: [
        call('c1', 'unschedule', { id: 0 }),
        call('c2', 'schedule', { ...DAILY, cron: '0 9 * * *' }),
        answer('Moved'),
      ],
      beforeStep: async (index) => {
        if (index === 0)
          await fx.storeItems(chat.chatId, ['do this at 9 from now on']);
      },
    });
    await look();
    await fired(chat.chatId);

    expect(await list(chat.chatId)).toMatchObject([
      { cron: '0 8 * * *' },
      { cron: '0 9 * * *' },
    ]);
  });

  it('takes a pending job notice with it, before its own item', async () => {
    const chat = await ownerChat();
    // A cancelled job starts no Run, so its notice waits for the next one.
    await settleJob(chat, { state: 'cancelled', stoppedBy: 'owner' });
    await add(chat.chatId);
    script(chat, [answer('Done')]);
    await look();
    await fired(chat.chatId);

    const producers = await producersOf(chat.chatId);
    expect(producers).toContain('job');
    expect(producers.indexOf('job')).toBeLessThan(
      producers.indexOf('schedule'),
    );
    expect(
      await fx.db((tx) =>
        new ChatDeliveriesRepository(tx).listPending(chat.chatId, fx.userId),
      ),
    ).toEqual([]);
  });

  it('keeps the limits in the Run of a job that a scheduled Run started', async () => {
    const chat = await ownerChat();
    await add(chat.chatId);
    script(chat, [answer('Started')]);
    await look();
    const [run] = await fired(chat.chatId);

    script(chat, [
      call('c1', 'monitor', {
        path: 'https://github.com/usestead/stead/pull/7',
      }),
      call('c2', 'write', { path: `chat://${chat.chatId}`, content: 'Do it' }),
      call('c3', 'bash', { command: 'true', async: true, monitor: true }),
      call('c4', 'schedule', { ...DAILY, title: 'Another' }),
      answer('Finished'),
    ]);
    await settleJob(
      { ...chat, runId: run.id },
      { state: 'succeeded', result: { exitCode: 0 } },
      'schedule',
    );

    const scheduled = await fired(chat.chatId);
    expect(scheduled).toHaveLength(2);
    expect(await refusals(scheduled[1].id)).toHaveLength(4);
    expect(await list(chat.chatId)).toHaveLength(1);
  });

  it('lets the owner ask for a schedule in a Run that a job notice joined', async () => {
    const chat = await fx.seed();
    await fx.db((tx) =>
      new RunEventsRepository(tx).append(chat.runId, 'run.created', {
        messageId: chat.userMessage.id,
      }),
    );
    await fx.launch(
      chat,
      [
        call('c1', 'unschedule', { id: 9 }),
        call('c2', 'schedule', DAILY),
        answer('Scheduled'),
      ],
      async (index) => {
        if (index === 0)
          await settleJob(chat, {
            state: 'succeeded',
            result: { exitCode: 0 },
          });
      },
    );
    await fx.terminal(chat.runId);

    const [run] = await runsOf(chat.chatId);
    expect(run.messageId).not.toBe(chat.userMessage.id);
    expect(await list(chat.chatId)).toMatchObject([DAILY]);
  });

  it('names its instruction after a compaction, not an older message', async () => {
    const chat = await ownerChat();
    await add(chat.chatId);

    const summarize = vi
      .spyOn(
        fx.harness.moduleRef.get(CompactionService),
        'computeBoundarySummary',
      )
      .mockImplementation((input) =>
        Promise.resolve({
          uptoSeq: input.plan.uptoSeq,
          summary: 'automatic checkpoint',
          usage: {},
        }),
      );

    fx.harness.models.register(chat.modelId, {
      kind: 'step-script',
      steps: [
        call('c1', 'unschedule', { id: 8 }),
        call('c2', 'unschedule', { id: 9 }),
        answer('Done'),
      ],
      compactionThresholdTokens: 50_000,
      requestUsages: [REQUEST_USAGE, REQUEST_USAGE, REQUEST_USAGE],
    });
    const before = fx.harness.models.prompts.length;
    await look();
    expect(await fired(chat.chatId)).toMatchObject([{ status: 'completed' }]);
    summarize.mockRestore();

    const resumed = fx.harness.models.prompts
      .slice(before + 1)
      .map((prompt) => flatten(prompt).join('\n'));

    expect(resumed).toHaveLength(2);

    for (const prompt of resumed)
      expect(prompt).toContain(
        `The owner's current request was:\n\n${DAILY.prompt}`,
      );
  });

  it('gives a Regenerate the same item', async () => {
    const chat = await ownerChat();
    await add(chat.chatId);
    fx.harness.models.register(chat.modelId, { kind: 'provider-error' });
    await look();
    const [failed] = await fired(chat.chatId);
    expect(failed.status).toBe('failed');

    const host = await hostOf(chat.chatId);

    const { run } = await fx.db((tx) =>
      createRunForMessage(
        tx,
        {
          userId: fx.userId,
          chatId: chat.chatId,
          modelId: chat.modelId,
          selector: chat.modelId,
          effort: undefined,
          selectedEffort: undefined,
          selectionRevision: null,
          permissionMode: 'default',
          targetRunId: crypto.randomUUID(),
          followUp: {
            action: 'regenerate',
            sourceRunId: failed.id,
            replacesUsage: true,
            notice: false,
          },
        },
        host,
      ),
    );

    const launched = await fx.launch(
      { ...chat, runId: run.id, userMessage: toRunUserMessage(host) },
      [answer('Again')],
    );

    await fx.terminal(run.id);

    const prompt = launched.prompts()[0]?.join('\n') ?? '';
    expect(prompt).toContain(DAILY.prompt);
    expect(prompt.match(/producer="schedule"/gu)).toHaveLength(1);
  });

  it('shows no owner the schedules of another, and the look returns ids only', async () => {
    const chat = await ownerChat();
    const { id } = await add(chat.chatId);
    const stranger = await createUser(fx.harness.db, 'stranger');

    const seen = await fx.harness.tenantDb.runAs(stranger, async (tx) => {
      const store = new ChatScheduleStore(tx);

      return [
        await store.findById(id, fx.userId),
        ...(await store.list({ chatId: chat.chatId, ownerUserId: fx.userId })),
        await store.remove({ chatId: chat.chatId, ownerUserId: fx.userId }, 1),
      ];
    });

    expect(seen).toEqual([undefined, false]);

    await fx.harness.moduleRef
      .get(ScheduleRunService)
      .fire({ scheduleId: id, ownerUserId: stranger });
    expect(await fired(chat.chatId)).toEqual([]);

    const rows = await fx.harness.tenantDb.runAsPublic((tx) =>
      tx.execute(sql`select * from stead_due_schedules()`, 'objects'),
    );

    expect([...rows]).toContainEqual({
      schedule_id: id,
      schedule_owner_user_id: fx.userId,
    });
    expect([
      ...(await fx.harness.tenantDb.runAsPublic((tx) =>
        tx.select().from(chatSchedules),
      )),
    ]).toEqual([]);
    await fx.db((tx) => tx.delete(chatSchedules));
  });

  it('stores the item in the host message', async () => {
    const chat = await ownerChat();
    await add(chat.chatId);
    script(chat, [answer('Done')]);
    await look();
    await fired(chat.chatId);

    expect(await producersOf(chat.chatId)).toContain('schedule');
  });
});
