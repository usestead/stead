/**
 * Which `write` calls of a Run reach another Chat (chat-messaging), through the
 * `write` tool and the writer of the worker, against Postgres and pg-boss. A
 * refused call must leave no trace: no item, no message, no Run, no queue job,
 * no charge, and no native attempt. A test calls the tool with the context of a
 * claimed Run. `chat-write-tool.integration.test.ts` sends through the model
 * loop.
 *
 * Needs TEST_DATABASE_URL; run by `test:integration`.
 */

import { randomUUID } from 'node:crypto';

import { asc, eq, sql } from 'drizzle-orm';

import { ChatsRepository, MessagesRepository } from '../chats/chats-repository';
import { chatDeliveries, chats, type Run } from '../db/schema';
import { type PermissionMode } from '../db/schema/permission-mode';
import { InstanceConfigService } from '../instance-config/instance-config.service';
import { useChatMessageRunsFixture } from '../testing/chat-message-runs.test-fixture';
import { createUser } from '../testing/worker-harness';
import { type ToolContext, type ToolResult } from '../tools/types';
import { NativeFilesRepository } from './native-files-repository';
import { RunExecutionService } from './run-execution.service';
import { RUNS_QUEUE } from './run-queues';
import { RunWaitService } from './run-wait.service';
import { RunsRepository } from './runs-repository';

if (!process.env['TEST_DATABASE_URL']) {
  throw new Error(
    'chat-writer.integration.test.ts requires TEST_DATABASE_URL; run it with `pnpm --filter api test:integration`.',
  );
}

vi.setConfig({ testTimeout: 90_000 });

const NOT_FOUND = {
  status: 'error',
  type: 'not_found',
  message: 'The Chat resource was not found.',
};

const EXECUTOR_UNAVAILABLE = {
  status: 'error',
  type: 'executor_unavailable',
  message: 'This Run cannot use this native executor.',
};

describe('a write of a Run to another Chat', () => {
  const t = useChatMessageRunsFixture('chat-writer');

  afterEach(() => vi.restoreAllMocks());

  /** Chat B with one completed owner Run, so a message can start a Run there. */
  const recipient = async (permissionMode: PermissionMode = 'default') =>
    (
      await t.settle(
        await t.send((await t.createChat()).id, { permissionMode }),
        'completed',
      )
    ).chatId;

  async function source(permissionMode: PermissionMode = 'default') {
    const run = await t.sourceRun(permissionMode);

    return { run, context: await t.claim(run) };
  }

  /** Everything a write can leave in a Chat, as its owner reads it. */
  async function footprint(chatId: string, ownerId = t.fx.userId) {
    const { harness } = t.fx;
    const schema = sql.identifier(process.env['PGBOSS_SCHEMA'] ?? '');

    return {
      ...(await harness.tenantDb.runAs(ownerId, async (tx) => ({
        items: await tx
          .select()
          .from(chatDeliveries)
          .where(eq(chatDeliveries.chatId, chatId)),
        messages: await new MessagesRepository(tx).findByChatId(
          chatId,
          ownerId,
        ),
        runs: await new RunsRepository(tx).findByChatId(chatId, ownerId),
      }))),
      jobs: [
        ...(await harness.db.execute(
          sql`SELECT id FROM ${schema}.job
              WHERE name = ${RUNS_QUEUE.name} AND data->>'chatId' = ${chatId}`,
        )),
      ],
    };
  }

  const nativeEvents = async (run: Run) =>
    (await t.fx.events(run.id))
      .filter(({ eventType }) => eventType.startsWith('native.'))
      .map(({ eventType, payload }) => [eventType, payload]);

  /** The result of a call that must change nothing in either Chat. */
  async function refused(
    { run, context }: { run: Run; context: ToolContext },
    path: string,
    input: Parameters<typeof t.callWrite>[2] & {
      recipientId?: string;
      ownerId?: string;
    } = {},
  ): Promise<ToolResult> {
    const { recipientId = run.chatId, ownerId, ...call } = input;

    const state = async () => ({
      sender: await footprint(run.chatId),
      recipient: await footprint(recipientId, ownerId),
      count: await t.chainCount((await t.requireRun(run.id)).writeChainId),
      native: await nativeEvents(run),
    });

    const before = await state();
    const result = await t.callWrite(context, path, call);
    expect(await state()).toEqual(before);

    return result;
  }

  it('A Run writes to another Chat', async () => {
    const { run, context } = await source();
    const chatId = await recipient();
    const path = `chat://${chatId}`;

    const result = await t.callWrite(context, path, { toolCallId: 'call-1' });

    expect(result).toEqual({
      status: 'success',
      operation: 'write',
      path,
      delivery: 'started',
    });
    const { items, runs, jobs } = await footprint(chatId);
    // The started Run has its queue job, so `footprint` sees the jobs of a Chat.
    expect(jobs).toContainEqual({ id: runs.at(-1)?.id });
    expect(items).toMatchObject([
      {
        producer: 'chat',
        messageKind: 'written',
        senderRef: run.chatId,
        messageTitle: 'Chat chat-writer',
        messageBody: 'Review round 3',
        sourceRunId: run.id,
        writeBack: false,
        writeChainId: run.writeChainId,
        settings: { permissionMode: 'default' },
        state: 'delivered',
        runId: runs.at(-1)?.id,
      },
    ]);
    expect(await t.chainCount(run.writeChainId)).toBe(1);
    expect(await nativeEvents(run)).toEqual([
      ['native.attempt', { toolCallId: 'call-1', operation: 'write', path }],
      ['native.result', { toolCallId: 'call-1', result }],
    ]);
  });

  it('stores the effective mode of a source Run that its worker lowered', async () => {
    const { context } = await source('bypass');
    const chatId = await recipient('bypass');

    await t.callWrite(
      { ...context, permissionMode: 'default' },
      `chat://${chatId}`,
    );

    expect((await footprint(chatId)).items).toMatchObject([
      { settings: { permissionMode: 'default' } },
    ]);
    expect((await t.latestRun(chatId)).permissionMode).toBe('default');
  });

  /** Whether each message that the Chat got is a write back, oldest first. */
  const writeBacksIn = async (chatId: string) =>
    (
      await t.fx.db((tx) =>
        tx
          .select({ writeBack: chatDeliveries.writeBack })
          .from(chatDeliveries)
          .where(eq(chatDeliveries.chatId, chatId))
          .orderBy(asc(chatDeliveries.position)),
      )
    ).map(({ writeBack }) => writeBack);

  /** A Run of Chat A wrote to an idle Chat B and ended. Chat B has a live Run. */
  async function exchange() {
    const { run, context } = await source();
    const b = await recipient();
    await t.callWrite(context, `chat://${b}`);
    await t.settle(run, 'completed');

    return { a: run.chatId, b, started: await t.latestRun(b) };
  }

  it('Each message to the sender Chat in the turn of a first message is a write back', async () => {
    const { a, b, started } = await exchange();
    const context = await t.claim(started);
    const other = await recipient();

    for (const chatId of [a, a, other])
      await t.callWrite(context, `chat://${chatId}`);

    expect(await writeBacksIn(b)).toEqual([false]);
    expect(await writeBacksIn(a)).toEqual([true, true]);
    expect(await writeBacksIn(other)).toEqual([false]);
  });

  it('A message from a follow-up Run of that turn is a write back', async () => {
    const { a, started } = await exchange();
    await t.storePartialReply(started);
    const failed = await t.settle(started, 'failed');

    const continued = await t.followUp(failed, 'continue');
    await t.callWrite(await t.claim(continued), `chat://${a}`);

    expect(await writeBacksIn(a)).toEqual([true]);
  });

  it('A message from a Run that a write back started is a first message', async () => {
    const { a, b, started } = await exchange();
    await t.callWrite(await t.claim(started), `chat://${a}`);

    await t.callWrite(await t.claim(await t.latestRun(a)), `chat://${b}`);

    expect(await writeBacksIn(b)).toEqual([false, false]);
  });

  it('A message from a Run that a job notice started is a first message', async () => {
    const { a, started } = await exchange();
    const job = await t.startJob(started);
    await t.settle(started, 'completed');
    await t.settleJob(job);
    const notice = await t.latestRun(started.chatId);
    expect(notice.id).not.toBe(started.id);

    await t.callWrite(await t.claim(notice), `chat://${a}`);

    expect(await writeBacksIn(a)).toEqual([false]);
  });

  it('A message after an owner steer in the same Run is a first message', async () => {
    const { a, started } = await exchange();
    const steered = await t.ownerSteer(started);
    expect(steered.id).toBe(started.id);

    await t.callWrite(await t.claim(steered), `chat://${a}`);

    expect(await writeBacksIn(a)).toEqual([false]);
  });

  it('A message from an owner Run that took a pending message is a first message', async () => {
    const { run, context } = await source();
    // A message of a `default` Run waits behind a live `bypass` Run.
    const live = await t.sourceRun('bypass');
    await t.callWrite(context, `chat://${live.chatId}`);
    await t.settle(live, 'cancelled');
    const owner = await t.send(live.chatId);
    expect(await t.pendingIds(live.chatId)).toEqual([]);

    await t.callWrite(await t.claim(owner), `chat://${run.chatId}`);

    expect(await writeBacksIn(run.chatId)).toEqual([false]);
  });

  it('A message from a Run that a written message joined is a first message', async () => {
    const { run, context } = await source();
    const live = await t.sourceRun();
    await t.callWrite(context, `chat://${live.chatId}`);
    const joined = await t.boundary(live);

    await t.callWrite(await t.claim(joined), `chat://${run.chatId}`);

    expect(await writeBacksIn(run.chatId)).toEqual([false]);
  });

  describe('the arguments of the call', () => {
    it('A message locator is refused, and so is a selector or no Chat', async () => {
      const from = await source();
      const recipientId = await recipient();

      for (const path of [
        `chat://${recipientId}/4`,
        `chat://${recipientId}:M1-2`,
        'chat://',
        'chat://not-a-uuid',
      ])
        expect(await refused(from, path, { recipientId })).toMatchObject({
          type: 'invalid_path',
        });
    });

    it.each([
      ['A replace is refused', { replace: true }],
      ['Empty content is refused', { content: '' }],
    ])('%s', async (_scenario, input) => {
      const recipientId = await recipient();

      expect(
        await refused(await source(), `chat://${recipientId}`, {
          recipientId,
          ...input,
        }),
      ).toMatchObject({ type: 'invalid_input' });
    });

    it('A Run names its own Chat', async () => {
      const from = await source();

      expect(await refused(from, `chat://${from.run.chatId}`)).toMatchObject({
        type: 'unsupported_operation',
      });
    });

    it('sends a body with a character that Postgres cannot store', async () => {
      const recipientId = await recipient();
      const { context } = await source();

      expect(
        await t.callWrite(context, `chat://${recipientId}`, {
          content: 'a\u0000b',
        }),
      ).toMatchObject({ status: 'success' });
      // The replacement stays visible, as in each stored model text.
      expect((await footprint(recipientId)).items).toMatchObject([
        { messageBody: 'a\uFFFDb' },
      ]);
    });
  });

  describe('a Chat that the owner cannot reach', () => {
    async function foreignChat(archivedAt: Date | null) {
      const { harness } = t.fx;
      const ownerId = await createUser(harness.db, 'writer-other');

      const recipientId = await harness.tenantDb.runAs(ownerId, async (tx) => {
        const chat = await new ChatsRepository(tx).create({
          ownerUserId: ownerId,
          title: 'Private',
        });

        await tx.update(chats).set({ archivedAt }).where(eq(chats.id, chat.id));
        // With an owner-accepted mode, only the owner check can refuse.
        await new RunsRepository(tx).create({
          chatId: chat.id,
          messageId: null,
          userId: ownerId,
          modelId: 'model',
          followUpAction: 'continue',
        });

        return chat.id;
      });

      return { ownerId, recipientId };
    }

    it('An absent Chat is not found', async () => {
      expect(await refused(await source(), `chat://${randomUUID()}`)).toEqual(
        NOT_FOUND,
      );
    });

    it.each<[string, PermissionMode, Date | null]>([
      ['A Chat of another owner looks like no Chat', 'default', null],
      [
        'An archived Chat of another owner still looks like no Chat',
        'default',
        new Date(),
      ],
      ['Bypass does not open another owner', 'bypass', null],
    ])('%s', async (_scenario, mode, archivedAt) => {
      const { ownerId, recipientId } = await foreignChat(archivedAt);
      expect((await footprint(recipientId, ownerId)).runs).toHaveLength(1);

      expect(
        await refused(await source(mode), `chat://${recipientId}`, {
          recipientId,
          ownerId,
        }),
      ).toEqual(NOT_FOUND);
    });

    it('A deleted Chat looks like no Chat', async () => {
      const recipientId = await recipient();
      await t.chatsService().deleteChat(t.fx.userId, recipientId);

      expect(
        await refused(await source(), `chat://${recipientId}`, {
          recipientId,
        }),
      ).toEqual(NOT_FOUND);
    });
  });

  describe('a Chat that takes no message', () => {
    const archive = (chatId: string, archived: boolean) =>
      t.fx.db((tx) =>
        new ChatsRepository(tx).update(chatId, t.fx.userId, { archived }),
      );

    it('A write to an archived Chat is refused', async () => {
      const recipientId = await recipient();
      await archive(recipientId, true);

      expect(
        await refused(await source(), `chat://${recipientId}`, {
          recipientId,
        }),
      ).toMatchObject({ type: 'conflict' });
    });

    it('An unarchived Chat keeps its pending message', async () => {
      const live = await t.send((await t.createChat()).id);
      const path = `chat://${live.chatId}`;
      await t.callWrite((await source()).context, path);
      const pending = await t.pendingIds(live.chatId);
      await t.settle(live, 'cancelled');

      await archive(live.chatId, true);
      await archive(live.chatId, false);

      expect(pending).toHaveLength(1);
      expect(await t.pendingIds(live.chatId)).toEqual(pending);
      expect(await t.runsOf(live.chatId)).toHaveLength(1);
    });

    it('A new fork is refused, and a send by the owner opens the Chat', async () => {
      const from = await source();

      const fork = await t
        .chatsService()
        .forkChat(await recipient(), t.fx.userId, undefined);

      const path = `chat://${fork.id}`;

      const refusal = await refused(from, path, { recipientId: fork.id });

      expect(refusal).toEqual({
        status: 'error',
        type: 'unavailable',
        message:
          'That Chat cannot take a message yet. The owner must first send a message in it.',
      });

      await t.settle(await t.send(fork.id), 'completed');

      expect(await t.callWrite(from.context, path)).toMatchObject({
        status: 'success',
        delivery: 'started',
      });
    });

    it('A disabled read-only has no lower mode', async () => {
      const recipientId = await recipient('read-only');
      const from = await source();
      vi.spyOn(
        t.service(InstanceConfigService).config.tools,
        'permissionModes',
        'get',
      ).mockReturnValue(['default']);

      expect(
        await refused(from, `chat://${recipientId}`, { recipientId }),
      ).toMatchObject({ type: 'unavailable' });
    });

    it('refuses while the model settings of the Chat are not valid', async () => {
      const recipientId = await recipient();
      const from = await source();
      vi.spyOn(t.fx.harness.models, 'resolveSelection').mockImplementation(
        () => {
          throw new Error('The model left the catalog.');
        },
      );

      expect(
        await refused(from, `chat://${recipientId}`, { recipientId }),
      ).toMatchObject({ type: 'unavailable' });
    });
  });

  describe('a Run that may not send', () => {
    it('A superseded worker calls write', async () => {
      const { run, context } = await source();
      const recipientId = await recipient();
      const current = await t.claim(run);

      expect(
        await refused({ run, context }, `chat://${recipientId}`, {
          recipientId,
        }),
      ).toEqual(EXECUTOR_UNAVAILABLE);
      // The attempt that replaced it sends.
      expect(await t.callWrite(current, `chat://${recipientId}`)).toMatchObject(
        { status: 'success' },
      );
    });

    it('A stopped Run calls write', async () => {
      const from = await source();
      const recipientId = await recipient();
      await t.fx.db((tx) =>
        new RunsRepository(tx).requestCancel(from.run.id, t.fx.userId),
      );

      expect(
        await refused(from, `chat://${recipientId}`, { recipientId }),
      ).toEqual(EXECUTOR_UNAVAILABLE);
    });

    it.each(['awaiting_jobs', 'awaiting_quota'] as const)(
      'a Run in %s calls write',
      async (status) => {
        const from = await source();
        const recipientId = await recipient();
        const { run, context } = from;

        const wait = {
          runId: run.id,
          chatId: run.chatId,
          userId: t.fx.userId,
          attemptId: context.attemptId ?? '',
          parts: [],
          steps: {},
        };

        if (status === 'awaiting_jobs') {
          const job = await t.startJob(run);
          await t.service(RunWaitService).suspend({
            ...wait,
            toolCallId: job.toolCallId,
            toolInput: { jobs: [job.id], timeout: 3600 },
            jobIds: [job.id],
            deadline: new Date(Date.now() + 3_600_000).toISOString(),
          });
        } else {
          const wakeAt = new Date(Date.now() + 86_400_000).toISOString();
          await t.service(RunWaitService).suspendForQuota({
            ...wait,
            awaiting: {
              kind: 'quota',
              failureClass: 'quota_exhausted',
              resetsAt: wakeAt,
              wakeAt,
              resumeAt: 'request',
              waitCount: 1,
            },
          });
        }

        expect((await t.requireRun(run.id)).status).toBe(status);
        expect(
          await refused(from, `chat://${recipientId}`, { recipientId }),
        ).toEqual(EXECUTOR_UNAVAILABLE);
      },
    );

    it.each(['completed', 'failed', 'cancelled', 'expired'] as const)(
      'a %s Run calls write',
      async (status) => {
        const from = await source();
        const recipientId = await recipient();
        await t.settle(from.run, status);

        expect(
          await refused(from, `chat://${recipientId}`, { recipientId }),
        ).toEqual(EXECUTOR_UNAVAILABLE);
      },
    );
  });

  it('A worker fails after the write commits', async () => {
    const { run, context } = await source();
    const chatId = await recipient();

    const sent = await t.callWrite(context, `chat://${chatId}`, {
      toolCallId: 'call-1',
    });

    const redelivered = await t.service(RunExecutionService).claimRun({
      runId: run.id,
      chatId: run.chatId,
      userId: t.fx.userId,
    });

    // The new attempt asks no model: it settles the Run.
    expect(redelivered).toMatchObject({ nativeRecovery: true });
    expect((await footprint(chatId)).items).toHaveLength(1);
    expect(await t.chainCount(run.writeChainId)).toBe(1);
    expect(
      await t.fx.db((tx) =>
        new NativeFilesRepository(tx).priorOutcome(run.id, 'call-1'),
      ),
    ).toEqual(sent);
  });

  it('sends one message for one call', async () => {
    const { run, context } = await source();
    const chatId = await recipient();
    const call = { toolCallId: 'call-1' };

    const first = await t.callWrite(context, `chat://${chatId}`, call);
    const again = await t.callWrite(context, `chat://${chatId}`, call);

    expect(again).toEqual(first);
    expect((await footprint(chatId)).items).toHaveLength(1);
    expect(await t.chainCount(run.writeChainId)).toBe(1);
  });

  describe('the delivery in the result', () => {
    it.each<[string, PermissionMode, PermissionMode, string]>([
      [
        'A write that joins a live Run reports a steer',
        'bypass',
        'default',
        'steered',
      ],
      ['A write that must wait reports a queue', 'default', 'bypass', 'queued'],
    ])('%s', async (_scenario, writer, live, delivery) => {
      const { context } = await source(writer);

      const { chatId } = await t.send((await t.createChat()).id, {
        permissionMode: live,
      });

      expect(await t.callWrite(context, `chat://${chatId}`)).toMatchObject({
        delivery,
      });
      expect(await t.runsOf(chatId)).toHaveLength(1);
      expect(await t.pendingIds(chatId)).toHaveLength(1);
    });

    it('a live Run that the owner stopped leaves a message pending', async () => {
      const { context } = await source();
      const live = await t.sourceRun();
      await t.claim(live);
      await t.fx.db((tx) =>
        new RunsRepository(tx).requestCancel(live.id, t.fx.userId),
      );

      expect(await t.callWrite(context, `chat://${live.chatId}`)).toMatchObject(
        {
          delivery: 'queued',
        },
      );

      await t.settle(live, 'cancelled');
      expect(await t.pendingIds(live.chatId)).toHaveLength(1);
      expect(await t.runsOf(live.chatId)).toHaveLength(1);
    });

    it('A compaction Run leaves a message pending', async () => {
      const { context } = await source();
      const chatId = await recipient();
      await t.compact(chatId);

      expect(await t.callWrite(context, `chat://${chatId}`)).toMatchObject({
        delivery: 'queued',
      });
    });

    it.each<[string, PermissionMode, string]>([
      ['takes', 'default', 'steered'],
      ['cannot take', 'read-only', 'queued'],
    ])(
      'the Run of an older message %s the new one',
      async (_case, writer, delivery) => {
        const older = await source();
        const later = await source(writer);

        const live = await t.send((await t.createChat()).id, {
          permissionMode: 'bypass',
        });

        const path = `chat://${live.chatId}`;
        await t.callWrite(older.context, path);
        await t.settle(live, 'cancelled');

        // Round 4 releases round 3.
        expect(await t.callWrite(later.context, path)).toMatchObject({
          delivery,
        });
        expect(await t.latestRun(live.chatId)).toMatchObject({
          origin: 'agent',
          status: 'queued',
          permissionMode: 'default',
        });
        expect(await t.pendingIds(live.chatId)).toHaveLength(1);
      },
    );
  });

  describe('a Stop or a deletion around a message', () => {
    it('The owner stops one of two Chats', async () => {
      const a = await source();
      const chatId = await recipient();
      await t.callWrite(a.context, `chat://${chatId}`);
      const b = await t.latestRun(chatId);
      expect(
        await t.callWrite(await t.claim(b), `chat://${a.run.chatId}`),
      ).toMatchObject({ delivery: 'steered' });

      // The Stop of the API, and the end that its worker gives the Run.
      await t.fx.db((tx) =>
        new RunsRepository(tx).requestCancel(b.id, t.fx.userId),
      );
      await t.settle(b, 'cancelled');

      expect(await t.requireRun(a.run.id)).toMatchObject({
        finishedAt: null,
        cancelRequestedAt: null,
      });
      expect(
        await t.callWrite(a.context, `chat://${chatId}`, {
          content: 'Review round 4',
        }),
      ).toMatchObject({ delivery: 'started' });
      expect(await t.latestRun(chatId)).toMatchObject({
        origin: 'agent',
        writeChainId: a.run.writeChainId,
      });
    });

    it('A Chat with a pending message is deleted', async () => {
      const a = await source();
      const { chatId } = await t.sourceRun();
      const path = `chat://${chatId}`;
      expect(await t.callWrite(a.context, path)).toMatchObject({
        delivery: 'steered',
      });

      expect(await t.pendingIds(chatId)).toHaveLength(1);
      await t.chatsService().deleteChat(t.fx.userId, chatId);

      // The policy of the item names its owner only, so a row that stayed shows.
      expect(await t.pendingIds(chatId)).toEqual([]);
      expect(await t.requireRun(a.run.id)).toMatchObject({
        finishedAt: null,
        cancelRequestedAt: null,
      });
      expect(await t.callWrite(a.context, path)).toEqual(NOT_FOUND);
    });
  });
});
