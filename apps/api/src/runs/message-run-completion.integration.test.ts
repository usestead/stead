/**
 * What the end of a Run does with a pending Chat-to-Chat message
 * (chat-messaging), on the production services against Postgres and pg-boss: a
 * completed Run starts the oldest one, and no other end starts any.
 *
 * Needs TEST_DATABASE_URL; run by `test:integration`.
 */

import { ChatsRepository } from '../chats/chats-repository';
import { type Run } from '../db/schema';
import { type PermissionMode } from '../db/schema/permission-mode';
import { InstanceConfigService } from '../instance-config/instance-config.service';
import { useChatMessageRunsFixture } from '../testing/chat-message-runs.test-fixture';
import { answer } from '../testing/run-segments.test-fixture';
import { waitFor } from '../testing/support';
import { MessageRunService } from './chat-messages/message-run.service';
import { RunsRepository } from './runs-repository';

if (!process.env['TEST_DATABASE_URL']) {
  throw new Error(
    'message-run-completion.integration.test.ts requires TEST_DATABASE_URL; run it with `pnpm --filter api test:integration`.',
  );
}

vi.setConfig({ testTimeout: 90_000 });

describe('a pending message at the end of a Run', () => {
  const t = useChatMessageRunsFixture('message-completion');

  /** Chat B with a live owner Run that holds a message of a `default` Run. */
  async function heldMessage(permissionMode: PermissionMode = 'bypass') {
    const source = await t.sourceRun('default');
    const live = await t.send((await t.createChat()).id, { permissionMode });
    const { item, startedRunId } = await t.write(source, live.chatId);
    expect(startedRunId).toBeUndefined();

    return { source, live, item, chatId: live.chatId };
  }

  /**
   * The status of each Run of the Chat by its id. `created_at` does not order
   * them: the wall clock of the database can step back between two Runs.
   */
  const statusesIn = async (chatId: string) =>
    Object.fromEntries(
      (await t.runsOf(chatId)).map(({ id, status }) => [id, status]),
    );

  const startedOn = async (itemId: string) => {
    const item = await t.fx.itemState(itemId);

    return item?.state === 'delivered' && item.runId !== null
      ? t.requireRun(item.runId)
      : undefined;
  };

  it('A held message starts a Run when the Run completes', async () => {
    const { source, live, item, chatId } = await heldMessage();

    await t.settle(live, 'completed');

    expect(await t.runsOf(chatId)).toHaveLength(2);
    const started = await t.latestRun(chatId);
    expect((await startedOn(item.id))?.id).toBe(started.id);
    expect(started).toMatchObject({
      status: 'queued',
      origin: 'agent',
      permissionMode: 'default',
      writeChainId: source.writeChainId,
    });
    expect(await t.fx.harness.dispatch.jobState(started.id)).toBe('queued');
  });

  it('The owner withdraws a pending message', async () => {
    const { source, live, item, chatId } = await heldMessage();

    await t.withdraw(chatId, item.id);
    await t.settle(live, 'completed');

    expect(await t.runsOf(chatId)).toEqual([await t.requireRun(live.id)]);
    expect(await t.fx.itemState(item.id)).toMatchObject({
      state: 'withdrawn',
      runId: null,
    });
    // The sender Chat gets nothing for the withdrawal.
    expect(await t.pendingIds(source.chatId)).toEqual([]);
    expect(await t.runsOf(source.chatId)).toEqual([source]);
  });

  it('An owner queue item goes first', async () => {
    const { live, item, chatId } = await heldMessage();
    // Its mode makes the message not eligible, so its Run does not take it.
    await t.send(chatId, { delivery: 'queue', permissionMode: 'bypass' });

    await t.settle(live, 'completed');

    const promoted = await t.latestRun(chatId);
    expect(promoted).toMatchObject({ origin: 'owner', status: 'queued' });
    expect(promoted.id).not.toBe(live.id);
    expect(await t.pendingIds(chatId)).toEqual([item.id]);

    await t.settle(promoted, 'completed');

    expect((await startedOn(item.id))?.id).toBe((await t.latestRun(chatId)).id);
  });

  it('Two messages from one sender Chat keep their order', async () => {
    const { source, live, item, chatId } = await heldMessage();
    const later = await t.write(source, chatId, 'round 4');
    await t.settle(live, 'completed');
    const first = await startedOn(item.id);
    expect(await t.pendingIds(chatId)).toEqual([later.item.id]);

    if (!first) throw new Error('The first message started no Run.');

    await t.settle(first, 'completed');

    const second = await startedOn(later.item.id);
    expect(second?.id).not.toBe(first.id);
    expect(await t.runsOf(chatId)).toHaveLength(3);
  });

  it.each(['cancelled', 'failed', 'expired'] as const)(
    'A Stop leaves a message pending, as each end that is not a completion (%s)',
    async (status) => {
      const { live, item, chatId } = await heldMessage();

      await t.settle(live, status);

      expect(await t.runsOf(chatId)).toHaveLength(1);
      expect(await t.pendingIds(chatId)).toEqual([item.id]);
    },
  );

  it('starts no Run after a completed Run that the owner asked to stop', async () => {
    const { live, item, chatId } = await heldMessage();
    await t.fx.db((tx) =>
      new RunsRepository(tx).requestCancel(live.id, live.userId),
    );

    expect((await t.settle(live, 'completed')).status).toBe('completed');

    expect(await t.runsOf(chatId)).toHaveLength(1);
    expect(await t.pendingIds(chatId)).toEqual([item.id]);
  });

  it('A message that is not eligible for the owner Run starts a Run after it', async () => {
    const { live, item, chatId } = await heldMessage();
    await t.settle(live, 'cancelled');

    const owner = await t.send(chatId, { permissionMode: 'bypass' });
    expect(await t.pendingIds(chatId)).toEqual([item.id]);
    await t.settle(owner, 'completed');

    expect(await startedOn(item.id)).toMatchObject({
      origin: 'agent',
      permissionMode: 'default',
    });
  });

  it('The operator removes a mode while a message is pending', async () => {
    const { live, item, chatId } = await heldMessage('read-only');
    const later = await t.write(await t.sourceRun('default'), chatId);
    const { tools } = t.service(InstanceConfigService).config;
    const before = tools.permissionModes;
    tools.permissionModes = ['default'];

    try {
      await t.settle(live, 'completed');
    } finally {
      tools.permissionModes = before;
    }

    expect(await t.runsOf(chatId)).toHaveLength(1);
    expect(await t.pendingIds(chatId)).toEqual([item.id, later.item.id]);
  });

  it('starts no Run on a Chat that the owner archived meanwhile', async () => {
    const { live, item, chatId } = await heldMessage();
    await t.fx.db((tx) =>
      new ChatsRepository(tx).update(chatId, t.fx.userId, { archived: true }),
    );

    await t.settle(live, 'completed');

    expect(await t.runsOf(chatId)).toHaveLength(1);
    expect(await t.pendingIds(chatId)).toEqual([item.id]);
  });

  it('A message that waits for the settlement of the live Run starts its own Run', async () => {
    const source = await t.sourceRun('default');
    const live = await t.send((await t.createChat()).id);
    const service = t.service(MessageRunService);
    let late: ReturnType<typeof t.write> | undefined;

    vi.spyOn(service, 'startAfterCompletion').mockImplementationOnce(
      async (tx, owner) => {
        // The settlement holds the Chat and found no pending message.
        await service.startAfterCompletion(tx, owner);
        late = t.write(source, live.chatId);
        await t.chatLockWaiter();
      },
    );

    await t.settle(live, 'completed');
    const written = await late;

    expect(written?.item.state).toBe('delivered');
    expect(await t.pendingIds(live.chatId)).toEqual([]);
    expect(await statusesIn(live.chatId)).toEqual({
      [live.id]: 'completed',
      [written?.startedRunId ?? '']: 'queued',
    });
  });

  it('A settlement that waits for a message starts the Run of that message', async () => {
    const source = await t.sourceRun('default');
    const live = await t.send((await t.createChat()).id);
    let settling: Promise<Run> | undefined;

    const { item, startedRunId } = await t.write(
      source,
      live.chatId,
      'round 3',
      async () => {
        settling = t.settle(live, 'completed');
        await t.chatLockWaiter();
      },
    );

    // The message still found the Run live, and the settlement found it.
    expect(startedRunId).toBeUndefined();
    expect((await settling)?.status).toBe('completed');
    const started = await startedOn(item.id);
    expect(await t.pendingIds(live.chatId)).toEqual([]);
    expect(await statusesIn(live.chatId)).toEqual({
      [live.id]: 'completed',
      [started?.id ?? '']: 'queued',
    });
  });

  it('A job notice goes first after a monitor Run that had nothing to deliver', async () => {
    const { live, item, chatId } = await heldMessage('bypass');
    await t.settleJob(await t.startJob(live));
    const [, notice = ''] = await t.pendingIds(chatId);

    await t.settle(live, 'completed', { emptyMonitorTrigger: true });

    expect(await startedOn(notice)).toMatchObject({
      origin: 'owner',
      permissionMode: 'bypass',
    });
    expect(await t.pendingIds(chatId)).toEqual([item.id]);
    expect(await t.runsOf(chatId)).toHaveLength(2);
  });

  describe('a paused queue', () => {
    /** The owner stopped Chat B while a queue item was pending. */
    async function stoppedWithQueueItem() {
      const source = await t.sourceRun();
      const live = await t.send((await t.createChat()).id);
      await t.send(live.chatId, { delivery: 'queue' });
      const [ownerItem = ''] = await t.pendingIds(live.chatId);
      await t.settle(live, 'cancelled');
      const { startedRunId = '' } = await t.write(source, live.chatId);

      return {
        source,
        ownerItem,
        chatId: live.chatId,
        started: await t.requireRun(startedRunId),
      };
    }

    const pausedAt = async (chatId: string) =>
      (await t.chatOf(chatId)).queuePausedAt;

    it('The owner stopped a Chat with a queue item', async () => {
      const { ownerItem, chatId, started } = await stoppedWithQueueItem();
      const paused = await pausedAt(chatId);
      expect(paused).toBeInstanceOf(Date);

      await t.settle(started, 'completed');

      expect(await t.runsOf(chatId)).toHaveLength(2);
      expect(await t.pendingIds(chatId)).toEqual([ownerItem]);
      expect(await pausedAt(chatId)).toEqual(paused);
    });

    it('A paused queue does not hold a message', async () => {
      const { source, ownerItem, chatId, started } =
        await stoppedWithQueueItem();

      const { item } = await t.write(source, chatId, 'round 4');

      await t.settle(started, 'completed');

      expect((await startedOn(item.id))?.status).toBe('queued');
      expect(await t.pendingIds(chatId)).toEqual([ownerItem]);
      expect(await pausedAt(chatId)).toBeInstanceOf(Date);
    });

    it('The owner acts during a message-started Run', async () => {
      const { ownerItem, chatId, started } = await stoppedWithQueueItem();

      await t.send(chatId, { delivery: 'queue' });
      expect(await pausedAt(chatId)).toBeNull();
      const pending = await t.pendingIds(chatId);
      expect(pending).toEqual([ownerItem, expect.any(String)]);

      const starts: Array<Run | undefined> = [];
      let last = started;

      for (const id of pending) {
        await t.settle(last, 'completed');
        last = await t.latestRun(chatId);
        starts.push(await startedOn(id));
        expect(starts.at(-1)?.id).toBe(last.id);
      }

      expect(starts.map((run) => run?.origin)).toEqual(['owner', 'owner']);
    });
  });
});

describe('a pending message at the end of a Run on its worker', () => {
  const t = useChatMessageRunsFixture('completion-worker', {
    runsConcurrency: 1,
  });

  afterEach(() => vi.restoreAllMocks());

  /**
   * A live `bypass` Run of Chat B that gets a message of a `default` Run while
   * the model writes its last reply.
   */
  async function messageDuringReply() {
    const source = await t.sourceRun('default');
    await t.fx.terminal(source.id);
    const chat = await t.createChat();
    let itemId = '';

    t.fx.harness.models.register(chat.modelSelection?.selector ?? '', {
      kind: 'step-script',
      steps: [answer('the last reply')],
      beforeStep: async () => {
        if (itemId === '')
          itemId = (await t.write(source, chat.id, 'Review round 3')).item.id;
      },
    });

    const live = await t.send(chat.id, { permissionMode: 'bypass' });

    return {
      chatId: chat.id,
      live: await t.fx.terminal(live.id),
      item: () => t.fx.itemState(itemId),
    };
  }

  it('A message that is not eligible lets the Run complete, then starts its own', async () => {
    const { chatId, live, item } = await messageDuringReply();
    const { state, runId } = (await item()) ?? {};

    expect(live).toMatchObject({
      status: 'completed',
      permissionMode: 'bypass',
    });
    expect(state).toBe('delivered');
    expect(runId).not.toBe(live.id);

    const started = await t.fx.terminal(runId ?? '');
    expect(started).toMatchObject({
      status: 'completed',
      permissionMode: 'default',
    });
    // Its fallback relay starts a Run in the source Chat.
    await t.quiescent();
    expect(await t.fx.lines(chatId)).toEqual([
      'user:owner text',
      'assistant:the last reply',
      'user:',
      'assistant:the last reply',
    ]);
    expect(JSON.stringify(t.fx.harness.models.prompts)).toContain(
      'Review round 3',
    );
  });

  it('A failed enqueue leaves the completed reply and the pending message', async () => {
    const enqueue = vi
      .spyOn(t.fx.harness.dispatch, 'enqueueInTransaction')
      .mockRejectedValueOnce(new Error('injected queue failure'));

    const { chatId, live, item } = await messageDuringReply();

    expect(enqueue).toHaveBeenCalledOnce();
    expect(live.status).toBe('completed');
    expect(await t.fx.types(live.id)).toContain('run.completed');
    // The host message, the Run, and the delivery left with the savepoint.
    expect(await t.fx.lines(chatId)).toEqual([
      'user:owner text',
      'assistant:the last reply',
    ]);
    expect(await t.runsOf(chatId)).toEqual([live]);
    expect(await item()).toMatchObject({ state: 'pending', runId: null });
  });

  /** A compaction Run that stays live until `during` ended. */
  async function compaction(chatId: string, during: () => Promise<void>) {
    const chat = await t.chatOf(chatId);
    const modelId = chat.modelSelection?.selector ?? '';
    let first = true;

    t.fx.harness.models.register(modelId, {
      kind: 'step-script',
      steps: [answer('summary or reply')],
      beforeStep: async () => {
        if (!first) return;
        first = false;
        await during();
      },
    });

    const run = await t.compact(chatId);
    expect(await t.fx.terminal(run.id)).toMatchObject({
      kind: 'compaction',
      status: 'completed',
    });

    return run;
  }

  it('A compaction Run leaves a message pending until it completes', async () => {
    const source = await t.sourceRun('bypass');
    const owner = await t.send((await t.createChat()).id);
    await t.fx.terminal(owner.id);
    let itemId = '';

    await compaction(owner.chatId, async () => {
      const { item, startedRunId } = await t.write(source, owner.chatId);
      expect(startedRunId).toBeUndefined();
      itemId = item.id;
    });

    const item = await t.fx.itemState(itemId);
    expect(item?.state).toBe('delivered');
    expect(await t.fx.terminal(item?.runId ?? '')).toMatchObject({
      kind: 'turn',
      origin: 'agent',
      status: 'completed',
    });
  });

  /** A compaction Run that ends while a message and then a notice are pending. */
  async function bothPendingAfterCompaction(sourceMode: PermissionMode) {
    const source = await t.sourceRun(sourceMode);

    const owner = await t.send((await t.createChat()).id, {
      permissionMode: 'bypass',
    });

    await t.fx.terminal(owner.id);
    const job = await t.startJob(owner);
    let pending: Array<string> = [];

    const compacted = await compaction(owner.chatId, async () => {
      // The message is older than the notice, which still goes first.
      await t.write(source, owner.chatId);
      await t.settleJob(job);
      pending = await t.pendingIds(owner.chatId);
    });

    expect(pending).toHaveLength(2);
    const [messageItem = '', noticeItem = ''] = pending;

    return { owner, compacted, messageItem, noticeItem };
  }

  it('Both are pending after a compaction Run', async () => {
    const { owner, compacted, messageItem, noticeItem } =
      await bothPendingAfterCompaction('default');

    const messageRunId = await waitFor(
      async () => (await t.fx.itemState(messageItem))?.runId ?? undefined,
      20_000,
      'the Run of the message',
    );

    const notice = await t.fx.itemState(noticeItem);
    const noticeRunId = notice?.runId ?? '';
    await t.fx.terminal(messageRunId);

    // The host message of the notice comes before the one of the message.
    const message = await t.fx.itemState(messageItem);
    const delivered = [notice?.deliveredMessageId, message?.deliveredMessageId];
    expect(
      (await t.fx.messages(owner.chatId))
        .map(({ id }) => id)
        .filter((id) => delivered.includes(id)),
    ).toEqual(delivered);

    // One Run on the notice, with its settings, and one on the message.
    const runs = await t.runsOf(owner.chatId);
    expect(runs).toHaveLength(4);
    expect(
      runs.map(({ id, origin, permissionMode }) => ({
        id,
        origin,
        permissionMode,
      })),
    ).toEqual(
      expect.arrayContaining([
        { id: owner.id, origin: 'owner', permissionMode: 'bypass' },
        { id: compacted.id, origin: 'owner', permissionMode: 'default' },
        { id: noticeRunId, origin: 'owner', permissionMode: 'bypass' },
        { id: messageRunId, origin: 'agent', permissionMode: 'default' },
      ]),
    );
  });

  it('Both are pending after a compaction Run, and the message joins the Run of the notice', async () => {
    const { owner, messageItem, noticeItem } =
      await bothPendingAfterCompaction('bypass');

    const runId = (await t.fx.itemState(noticeItem))?.runId ?? '';
    await t.fx.terminal(runId);

    expect(await t.fx.itemState(messageItem)).toMatchObject({
      state: 'delivered',
      runId,
    });
    // The owner Run, the compaction Run, and the Run of the notice.
    expect(await t.runsOf(owner.chatId)).toHaveLength(3);
  });
});
