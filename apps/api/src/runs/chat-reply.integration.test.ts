/**
 * What Stead sends back to the Chat that wrote first when a Run of that turn
 * ends (chat-messaging), on the production services against Postgres. No worker
 * consumes here, so each case gives the job of the ended Run to the service.
 * `chat-reply-settlement.integration.test.ts` covers the enqueue and the workers.
 *
 * Needs TEST_DATABASE_URL; run by `test:integration`.
 */

import { asc, eq } from 'drizzle-orm';

import { ChatsRepository } from '../chats/chats-repository';
import { toSharedChatResponse } from '../chats/dto/chats.dto';
import {
  chatDeliveries,
  messages,
  runEvents,
  runs,
  type Run,
} from '../db/schema';
import { type PermissionMode } from '../db/schema/permission-mode';
import { InstanceConfigService } from '../instance-config/instance-config.service';
import { useChatMessageRunsFixture } from '../testing/chat-message-runs.test-fixture';
import { createUser } from '../testing/worker-harness';
import { ChatMessageReplyService } from './chat-messages/chat-message-reply.service';
import { RunsRepository } from './runs-repository';

if (!process.env['TEST_DATABASE_URL']) {
  throw new Error(
    'chat-reply.integration.test.ts requires TEST_DATABASE_URL; run it with `pnpm --filter api test:integration`.',
  );
}

vi.setConfig({ testTimeout: 90_000 });

type Fixture = ReturnType<typeof useChatMessageRunsFixture>;

const text = (value: string) => ({ type: 'text', text: value });

/** The Chat-to-Chat messages that a Chat got, oldest first. */
const receivedIn = (t: Fixture, chatId: string) =>
  t.fx.db((tx) =>
    tx
      .select()
      .from(chatDeliveries)
      .where(eq(chatDeliveries.chatId, chatId))
      .orderBy(asc(chatDeliveries.position)),
  );

describe('the end of a Run of a message-started turn', () => {
  const t = useChatMessageRunsFixture('chat-reply');

  const config = () => t.service(InstanceConfigService).config;

  const setModes = (modes: Array<PermissionMode>) => {
    config().tools.permissionModes = modes;
  };

  afterEach(() => {
    config().runs.maxWritesPerChain = 100;
    setModes(['default', 'read-only', 'bypass']);
  });

  const send = (run: Run, userId = t.fx.userId) =>
    t.service(ChatMessageReplyService).send({ runId: run.id, userId });

  const kindsIn = async (chatId: string) =>
    (await receivedIn(t, chatId)).map(({ messageKind }) => messageKind);

  const drops = async (run: Run) =>
    (await t.fx.events(run.id))
      .filter(({ eventType }) => eventType === 'chat_message.dropped')
      .map(({ payload }) => payload);

  /** Chat A wrote to an idle Chat B, which started `run`. Chat A is idle. */
  async function startedTurn(mode: PermissionMode = 'default') {
    const b = await t.settle(await t.sourceRun('bypass'), 'completed');
    const source = await t.sourceRun(mode);
    const { item, startedRunId = '' } = await t.write(source, b.chatId);
    await t.settle(source, 'completed');

    return { a: source.chatId, item, run: await t.requireRun(startedRunId) };
  }

  /** End `run` as `completed` with this final reply, and do its job. */
  async function complete(run: Run, parts = [text('Done')]): Promise<Run> {
    await reply(run, parts);
    const ended = await t.settle(run, 'completed');
    await send(ended);

    return ended;
  }

  /** The final reply of `run`, in place of one that an earlier Run left. */
  async function reply(run: Run, parts = [text('Done')]): Promise<void> {
    if (run.messageId === null) throw new Error('The Run has no message.');

    const { messageId } = run;
    await t.fx.db((tx) =>
      tx.delete(messages).where(eq(messages.inReplyTo, messageId)),
    );
    await t.storePartialReply(run, parts);
  }

  /** End `run` as `failed` with a partial reply, and do its job. */
  async function fail(run: Run): Promise<Run> {
    await reply(run, [text('partial')]);
    const ended = await t.settle(run, 'failed');
    await send(ended);

    return ended;
  }

  it('A Run ends without a write: one relay of the visible text starts a Run in the idle Chat', async () => {
    const { a, item, run } = await startedTurn();
    const long = 'Done: 3 files changed\n'.padEnd(50_000, '.');

    const ended = await complete(run, [
      { type: 'reasoning', text: 'I think' },
      text(long),
    ]);

    const [relay, ...others] = await receivedIn(t, a);
    const answer = await t.latestRun(a);

    const final = (await t.fx.messages(run.chatId)).find(
      ({ inReplyTo }) => inReplyTo === run.messageId,
    );

    expect(others).toEqual([]);
    expect(relay).toMatchObject({
      messageKind: 'relay',
      messageBody: long,
      replySeq: final?.seq,
      answersDeliveryId: item.id,
      senderRef: run.chatId,
      sourceRunId: run.id,
      state: 'delivered',
      runId: answer.id,
    });
    expect(answer).toMatchObject({
      origin: 'agent',
      writeChainId: run.writeChainId,
    });
    expect(await t.chainCount(run.writeChainId)).toBe(1);

    // A redelivered job, while the relay is there and after its Run ended.
    await send(ended);
    await t.settle(answer, 'completed');
    await send(ended);

    expect(await receivedIn(t, a)).toHaveLength(1);
    expect(await t.runsOf(a)).toHaveLength(2);
    expect(await t.chainCount(run.writeChainId)).toBe(1);
    expect(await drops(run)).toEqual([]);
  });

  it.each<[PermissionMode, PermissionMode]>([
    ['read-only', 'default'],
    ['bypass', 'read-only'],
  ])(
    'A relay of a %s Run starts a Run in a Chat with no live Run and the owner mode %s, with the lower mode',
    async (ended, accepted) => {
      const { a, run } = await startedTurn(ended);
      expect(run.permissionMode).toBe(ended);
      await t.settle(
        await t.send(a, { permissionMode: accepted }),
        'completed',
      );

      await complete(run);

      const relay = (await receivedIn(t, a)).at(-1);
      expect(relay?.settings).toMatchObject({ permissionMode: ended });
      expect(await t.latestRun(a)).toMatchObject({
        id: relay?.runId,
        permissionMode: 'read-only',
      });
    },
  );

  it('Two Runs of one turn that answer at once send one relay', async () => {
    const { a, run } = await startedTurn();
    await reply(run);
    const first = await t.settle(run, 'completed');
    let sent: Promise<Array<void>> | undefined;
    let second: Run | undefined;

    await t.fx.db(async (tx) => {
      await new ChatsRepository(tx).lock(a, t.fx.userId);
      const one = send(first);
      await t.chatLockWaiter();
      // The first job has read its reply. Now a Regenerate replaces it.
      const regenerated = await t.followUp(first, 'regenerate');
      await reply(regenerated, [text('Done again')]);
      second = await t.settle(regenerated, 'completed');
      sent = Promise.all([one, send(second)]);
      await t.chatLockWaiter(2);
    });
    await sent;

    // The first job sees that the second Run took its reply over.
    expect(await receivedIn(t, a)).toMatchObject([
      {
        messageKind: 'relay',
        messageBody: 'Done again',
        sourceRunId: second?.id,
      },
    ]);
    expect(await t.runsOf(a)).toHaveLength(2);
    expect(
      (await t.chainCount(first.writeChainId)) +
        (await t.chainCount(second?.writeChainId ?? '')),
    ).toBe(1);
  });

  it('A Regenerate takes the reply over while the job waits: only the new reply goes out', async () => {
    const { a, run } = await startedTurn();
    await reply(run, [text('the replaced reply')]);
    const first = await t.settle(run, 'completed');
    let sent: Promise<void> | undefined;
    let regenerated = first;

    await t.fx.db(async (tx) => {
      await new ChatsRepository(tx).lock(a, t.fx.userId);
      sent = send(first);
      await t.chatLockWaiter();
      regenerated = await t.followUp(first, 'regenerate');
      await reply(regenerated, [text('the new reply')]);
    });
    await sent;

    expect(await kindsIn(a)).toEqual([]);
    expect(await drops(first)).toEqual([]);

    await send(await t.settle(regenerated, 'completed'));

    expect(await receivedIn(t, a)).toMatchObject([
      {
        messageKind: 'relay',
        messageBody: 'the new reply',
        sourceRunId: regenerated.id,
      },
    ]);
  });

  it('Two failed Runs of one turn that report at once send one notice', async () => {
    const { a, run } = await startedTurn();
    await reply(run, [text('partial')]);
    const first = await t.settle(run, 'failed');
    const continued = await t.followUp(first, 'continue');
    await reply(continued, [text('partial')]);
    const second = await t.settle(continued, 'failed');
    let sent: Promise<Array<void>> | undefined;

    await t.fx.db(async (tx) => {
      await new ChatsRepository(tx).lock(a, t.fx.userId);
      sent = Promise.all([send(first), send(second)]);
      await t.chatLockWaiter(2);
    });
    await sent;

    expect(await kindsIn(a)).toEqual(['failure']);
    expect(
      (await t.chainCount(first.writeChainId)) +
        (await t.chainCount(second.writeChainId)),
    ).toBe(1);
  });

  it.each([
    [
      'A Run that sent a written message to the sender Chat sends no relay',
      false,
    ],
    [
      'The owner withdraws the message that the Run sent to the sender Chat',
      true,
    ],
  ])('%s', async (_scenario, withdrawn) => {
    const { a, run } = await startedTurn();
    // A live Run of Chat A leaves the message pending.
    await t.send(a);
    await t.callWrite(await t.claim(run), `chat://${a}`);
    const [back] = await receivedIn(t, a);

    if (withdrawn) await t.withdraw(a, back?.id ?? '');

    await complete(run);

    expect(await kindsIn(a)).toEqual(['written']);
    expect(await drops(run)).toEqual([]);
  });

  it('The sender Chat was deleted after a write to it: no relay is owed', async () => {
    const { a, run } = await startedTurn();
    await t.callWrite(await t.claim(run), `chat://${a}`);
    await t.settle(await t.latestRun(a), 'completed');
    await t.chatsService().deleteChat(t.fx.userId, a);

    await complete(run);

    expect(await drops(run)).toEqual([]);
  });

  it('A steered message gets no relay', async () => {
    const source = await t.settle(await t.sourceRun(), 'completed');
    const live = await t.sourceRun();
    await t.write(source, live.chatId);
    const joined = await t.boundary(live);
    expect(joined.messageId).not.toBe(live.messageId);

    await complete(joined);

    expect(await kindsIn(source.chatId)).toEqual([]);
  });

  it.each(['relay', 'failure'] as const)(
    'A %s causes neither a relay nor a notice',
    async (kind) => {
      for (const end of [complete, fail]) {
        const { a, run } = await startedTurn();
        await (kind === 'relay' ? complete(run) : fail(run));
        expect(await kindsIn(a)).toEqual([kind]);

        await end(await t.latestRun(a));

        // Chat B holds the message that started the turn, and nothing else.
        expect(await kindsIn(run.chatId)).toEqual(['written']);
      }
    },
  );

  /** Chat B wrote back to Chat A, which started the Run that this returns. */
  async function answeredTurn() {
    const { a, run } = await startedTurn();
    await t.callWrite(await t.claim(run), `chat://${a}`);
    const answered = await t.latestRun(a);
    expect((await receivedIn(t, a))[0]?.runId).toBe(answered.id);

    return { b: run.chatId, answered };
  }

  it('A write back does not cause a relay', async () => {
    const { b, answered } = await answeredTurn();

    await complete(answered);

    // Chat B holds the first message, and nothing else.
    expect(await kindsIn(b)).toEqual(['written']);
    expect(await drops(answered)).toEqual([]);
    expect(await t.chainCount(answered.writeChainId)).toBe(1);
  });

  it('A Run that a write back started fails: the Chat that wrote back gets one notice, and no relay of a Continue', async () => {
    const { b, answered } = await answeredTurn();

    const failed = await fail(answered);
    await complete(await t.followUp(failed, 'continue'));

    expect(await receivedIn(t, b)).toMatchObject([
      { messageKind: 'written' },
      {
        messageKind: 'failure',
        endedRunStatus: 'failed',
        sourceRunId: answered.id,
      },
    ]);
  });

  it.each([
    ['relay', () => complete],
    ['failure', () => fail],
  ])('A new request after a write back gets its %s', async (kind, end) => {
    const { a, run } = await startedTurn();
    await t.callWrite(await t.claim(run), `chat://${a}`, {
      content: 'Task 1 is done',
    });
    await complete(run);
    const coordinator = await t.latestRun(a);
    await t.callWrite(await t.claim(coordinator), `chat://${run.chatId}`, {
      content: 'Now do task 2',
    });
    await complete(coordinator);

    const second = await t.latestRun(run.chatId);
    expect(second.id).not.toBe(run.id);
    await end()(second);

    expect(await kindsIn(run.chatId)).toEqual(['written', 'written']);
    expect(await receivedIn(t, a)).toMatchObject([
      { messageKind: 'written', writeBack: true },
      { messageKind: kind, sourceRunId: second.id },
    ]);
  });

  it('The Chat that sent a write back is deleted before the Run ends: Stead owes and records nothing', async () => {
    const { a, run } = await startedTurn();
    await t.callWrite(await t.claim(run), `chat://${a}`);
    await t.settle(run, 'completed');
    const answered = await t.latestRun(a);
    await t.chatsService().deleteChat(t.fx.userId, run.chatId);

    await complete(answered);

    expect(await drops(answered)).toEqual([]);
  });

  it('A message from a Run that a relay started is a first message, and gets a relay', async () => {
    const { a, run } = await startedTurn();
    await complete(run);
    const answered = await t.latestRun(a);
    await t.callWrite(await t.claim(answered), `chat://${run.chatId}`);
    await t.settle(answered, 'completed');

    expect((await receivedIn(t, run.chatId)).at(-1)?.writeBack).toBe(false);

    await complete(await t.latestRun(run.chatId), [text('Done again')]);

    expect(await kindsIn(a)).toEqual(['relay', 'relay']);
  });

  it('A relay after an owner steer is charged to the new write chain', async () => {
    const { a, run } = await startedTurn();
    const steered = await t.ownerSteer(run);
    expect(steered.writeChainId).not.toBe(run.writeChainId);

    await complete(steered);

    expect(await kindsIn(a)).toEqual(['relay']);
    expect(await t.chainCount(steered.writeChainId)).toBe(1);
    expect(await t.chainCount(run.writeChainId)).toBe(0);
  });

  it('A relay waits for a live Run of a higher mode, behind an older message', async () => {
    const { a, run } = await startedTurn();
    const live = await t.send(a, { permissionMode: 'bypass' });
    const older = await t.write(await t.sourceRun(), a, 'older');
    await complete(run);
    const [, relay] = await receivedIn(t, a);
    expect(await t.pendingIds(a)).toEqual([older.item.id, relay?.id]);

    await t.settle(live, 'completed');
    expect(await t.pendingIds(a)).toEqual([relay?.id]);

    await t.settle(await t.latestRun(a), 'completed');
    expect((await receivedIn(t, a)).at(-1)).toMatchObject({
      messageKind: 'relay',
      state: 'delivered',
      runId: (await t.latestRun(a)).id,
    });
  });

  it('A Run fails after it sent a written message to the sender Chat', async () => {
    const { a, item, run } = await startedTurn();
    await t.callWrite(await t.claim(run), `chat://${a}`);
    const ended = await fail(run);
    await send(ended);

    const [, notice, ...others] = await receivedIn(t, a);
    expect(others).toEqual([]);
    expect(notice).toMatchObject({
      messageKind: 'failure',
      messageBody: null,
      endedRunStatus: 'failed',
      answersDeliveryId: item.id,
    });
    // The message that the Run wrote, and the notice.
    expect(await t.chainCount(run.writeChainId)).toBe(2);
  });

  it.each(['cancelled', 'completed', 'failed', 'expired'] as const)(
    'A Stop sends nothing for a Run that ends %s',
    async (status) => {
      const { a, run } = await startedTurn();
      await reply(run);
      await t.fx.db((tx) =>
        new RunsRepository(tx).requestCancel(run.id, t.fx.userId),
      );
      const ended = await t.settle(run, status);
      expect(ended.status).toBe(status);

      await send(ended);

      expect(await kindsIn(a)).toEqual([]);
      expect(await drops(run)).toEqual([]);
    },
  );

  it('A Run that has not ended sends nothing', async () => {
    const { a, run } = await startedTurn();
    await reply(run);
    await send(run);
    expect(await kindsIn(a)).toEqual([]);

    await send(await t.settle(run, 'completed'));
    expect(await kindsIn(a)).toEqual(['relay']);
  });

  it('A Continue sends the relay that the failed Run did not send', async () => {
    const { a, run } = await startedTurn();
    const continued = await t.followUp(await fail(run), 'continue');
    await complete(continued);

    expect(await kindsIn(a)).toEqual(['failure', 'relay']);
    expect(await t.chainCount(continued.writeChainId)).toBe(1);
  });

  it('A Regenerate sends no second relay', async () => {
    const { a, run } = await startedTurn();
    const again = await t.followUp(await complete(run), 'regenerate');
    await complete(again, [text('Another reply')]);

    expect(await kindsIn(a)).toEqual(['relay']);
    expect(await drops(again)).toEqual([]);
  });

  it('A second failure sends no second notice', async () => {
    const { a, run } = await startedTurn();
    await fail(await t.followUp(await fail(run), 'continue'));

    expect(await kindsIn(a)).toEqual(['failure']);
  });

  it.each([
    ['completes', () => complete],
    ['fails', () => fail],
  ])(
    'A Continue after an owner steer continues the turn of the owner, and %s',
    async (_case, end) => {
      const { a, run } = await startedTurn();
      const steered = await t.ownerSteer(run);
      await reply(steered, [text('partial')]);
      // Its own notice would hide a second one, so its job does not run.
      const failed = await t.settle(steered, 'failed');

      await end()(await t.followUp(failed, 'continue'));

      expect(await kindsIn(a)).toEqual([]);
    },
  );

  it.each<[string, (a: string, run: Run) => Promise<void>]>([
    [
      'write_chain_limit',
      async (_a, run) => {
        config().runs.maxWritesPerChain = 5;
        await t.setChainCount(run.writeChainId, 5);
      },
    ],
    [
      'chat_not_found',
      async (a) => void (await t.chatsService().deleteChat(t.fx.userId, a)),
    ],
    [
      'chat_archived',
      async (a) =>
        void (await t.fx.db((tx) =>
          new ChatsRepository(tx).update(a, t.fx.userId, { archived: true }),
        )),
    ],
    // The owner never started a Run in Chat A.
    [
      'unavailable',
      async (a) =>
        void (await t.fx.db((tx) => tx.delete(runs).where(eq(runs.chatId, a)))),
    ],
    // `read-only` has no lower mode.
    [
      'unavailable',
      () => {
        setModes(['default', 'bypass']);

        return Promise.resolve();
      },
    ],
  ])('Stead drops a relay and records %s', async (reason, arrange) => {
    const { a, run } = await startedTurn('read-only');
    await arrange(a, run);
    const before = await t.runsOf(a);
    const count = await t.chainCount(run.writeChainId);

    // A redelivered job records nothing more.
    await send(await complete(run));

    expect(await drops(run)).toEqual([
      {
        kind: 'relay',
        reason,
        recipientChatId: a,
        recipientTitle: 'Chat chat-reply',
      },
    ]);
    expect(await receivedIn(t, a)).toEqual([]);
    expect(await t.runsOf(a)).toEqual(before);
    expect(await t.chainCount(run.writeChainId)).toBe(count);
  });

  /** Stead dropped the relay of a completed Run, because its chain is full. */
  async function droppedRelay() {
    const { a, run } = await startedTurn();
    await t.fx.db((tx) =>
      new ChatsRepository(tx).update(a, t.fx.userId, { title: 'Sender plan' }),
    );
    config().runs.maxWritesPerChain = 5;
    await t.setChainCount(run.writeChainId, 5);

    const ended = await complete(run);
    expect(await drops(ended)).toHaveLength(1);

    return { a, run: ended };
  }

  /** The Runs whose dropped messages the owner sees in the Chat of `run`. */
  const shownDrops = async (run: Run) =>
    (
      await t
        .chatsService()
        .getChatMessages(run.chatId, t.fx.userId, { limit: 100 })
    )?.droppedMessages.map(({ runId, kind }) => ({ runId, kind }));

  it('A Regenerate that sends its relay takes the notice of the dropped one away', async () => {
    const { a, run } = await droppedRelay();
    const again = await t.followUp(run, 'regenerate');

    // The old reply stays until the new Run replaces it.
    expect(await shownDrops(run)).toEqual([{ runId: run.id, kind: 'relay' }]);

    await complete(again, [text('Another reply')]);

    expect(await kindsIn(a)).toEqual(['relay']);
    expect(await shownDrops(run)).toEqual([]);
  });

  it('A Regenerate that ends before its dispatch keeps the notice', async () => {
    const { run } = await droppedRelay();
    const again = await t.followUp(run, 'regenerate');
    await t.settle(again, 'failed');

    expect(await shownDrops(run)).toEqual([{ runId: run.id, kind: 'relay' }]);
  });

  it('Two dropped relays of one turn show one notice, of the Run with the reply', async () => {
    const { a, run } = await droppedRelay();
    const again = await t.followUp(run, 'regenerate');
    await t.setChainCount(again.writeChainId, 5);
    await complete(again, [text('Another reply')]);

    expect(await kindsIn(a)).toEqual([]);
    expect(await drops(again)).toHaveLength(1);
    expect(await shownDrops(run)).toEqual([{ runId: again.id, kind: 'relay' }]);
  });

  it('The history of the Chat of the ended Run holds the dropped relay, on each page of the turn', async () => {
    const { a, run } = await droppedRelay();

    const read = (
      chatId: string,
      options: { limit: number; beforeSeq?: number } = { limit: 100 },
      userId = t.fx.userId,
    ) => t.chatsService().getChatMessages(chatId, userId, options);

    const expected = [
      {
        runId: run.id,
        messageId: run.messageId,
        kind: 'relay',
        reason: 'write_chain_limit',
        recipientChatId: a,
        recipientTitle: 'Sender plan',
      },
    ];

    expect((await read(run.chatId))?.droppedMessages).toEqual(expected);

    // The page border is between the host message and the reply to it.
    const newest = await read(run.chatId, { limit: 1 });
    const [reply] = newest?.messages ?? [];
    expect(reply).toMatchObject({ role: 'assistant' });
    expect(newest?.droppedMessages).toEqual(expected);

    const older = await read(run.chatId, { limit: 1, beforeSeq: reply?.seq });
    expect(older?.messages).toMatchObject([{ id: run.messageId }]);
    expect(older?.droppedMessages).toEqual(expected);

    // The older turns of that Chat, and Chat A, have none.
    const before = await read(run.chatId, {
      limit: 100,
      beforeSeq: older?.messages[0]?.seq,
    });

    expect(before?.messages).not.toEqual([]);
    expect(before?.droppedMessages).toEqual([]);
    expect((await read(a))?.droppedMessages).toEqual([]);

    const other = await createUser(t.fx.harness.db, 'drop-reader');
    expect(await read(run.chatId, { limit: 100 }, other)).toBeUndefined();
  });

  it('The public view and the forks of that Chat hold nothing of the dropped relay', async () => {
    const { a, run } = await droppedRelay();
    const other = await createUser(t.fx.harness.db, 'drop-visitor');
    const service = t.chatsService();
    await t.fx.db((tx) =>
      new ChatsRepository(tx).update(run.chatId, t.fx.userId, {
        visibility: 'public',
      }),
    );

    // The public view has no identity, and row security hides each Run event.
    expect(
      await t.fx.harness.tenantDb.runAsPublic((tx) =>
        tx.select().from(runEvents),
      ),
    ).toEqual([]);

    const shared = await service.getSharedChat(run.chatId);
    const sharedFork = await service.forkSharedChat(run.chatId, other);
    const ownerFork = await service.forkChat(run.chatId, t.fx.userId);

    if (!shared || !sharedFork || !ownerFork)
      throw new Error('The Chat was not shared and forked.');

    const views = [
      toSharedChatResponse(shared.chat, shared.messages),
      await service.getChatMessages(sharedFork.id, other, { limit: 100 }),
      await service.getChatMessages(ownerFork.id, t.fx.userId, { limit: 100 }),
    ];

    for (const view of views) {
      const json = JSON.stringify(view);
      expect(json).toContain('Done');
      expect(json).not.toContain('write_chain_limit');
      expect(json).not.toContain('Sender plan');
      expect(json).not.toContain(a);
    }

    expect(views[0]).not.toHaveProperty('droppedMessages');
    expect(views.slice(1)).toMatchObject([
      { droppedMessages: [] },
      { droppedMessages: [] },
    ]);
  });

  it('A job with another owner changes nothing in the Chats of either owner', async () => {
    const other = await createUser(t.fx.harness.db, 'reply-other');
    const { a, run } = await startedTurn();
    await reply(run);
    const ended = await t.settle(run, 'completed');
    const events = await t.fx.types(run.id);

    await send(ended, other);

    expect(await receivedIn(t, a)).toEqual([]);
    expect(await t.fx.types(run.id)).toEqual(events);
    expect(
      await t.fx.harness.tenantDb.runAs(other, async (tx) => [
        ...(await tx.select().from(runs)),
        ...(await tx.select().from(chatDeliveries)),
      ]),
    ).toEqual([]);

    // The same job with the real owner sends the relay.
    await send(ended);
    expect(await kindsIn(a)).toEqual(['relay']);
  });
});
