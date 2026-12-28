/**
 * The Run that a Chat-to-Chat message starts on a Chat with no live Run
 * (chat-messaging), on the production services against Postgres and pg-boss.
 * No `write` path exists in this layer, so a message enters through
 * `MessageRunService.admit`, which that path will call.
 *
 * Needs TEST_DATABASE_URL; run by `test:integration`.
 */

import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { ChatDeliveriesRepository } from '../chats/chat-deliveries.repository';
import { ChatMessageDeliveriesRepository } from '../chats/chat-message-deliveries.repository';
import { ChatsRepository } from '../chats/chats-repository';
import { isContextItemPart } from '../chats/context-item';
import { type ChatDelivery, type Run } from '../db/schema';
import { type PermissionMode } from '../db/schema/permission-mode';
import { type Db } from '../db/tenant-db.service';
import { InstanceConfigService } from '../instance-config/instance-config.service';
import { useChatMessageRunsFixture } from '../testing/chat-message-runs.test-fixture';
import { answer, call } from '../testing/run-segments.test-fixture';
import { createUser } from '../testing/worker-harness';
import { latestOwnerMode } from './chat-messages/message-run-mode';
import {
  MessageRunService,
  type AdmittedMessage,
} from './chat-messages/message-run.service';
import { RunWaitService } from './run-wait.service';
import { RunsRepository } from './runs-repository';

if (!process.env['TEST_DATABASE_URL']) {
  throw new Error(
    'message-started-run.integration.test.ts requires TEST_DATABASE_URL; run it with `pnpm --filter api test:integration`.',
  );
}

vi.setConfig({ testTimeout: 90_000 });

describe('a message to a Chat with no live Run', () => {
  const t = useChatMessageRunsFixture('message-started');

  afterEach(() => vi.restoreAllMocks());

  /** Chat B after an owner Run of this mode ended with this status. */
  async function recipient(
    permissionMode: PermissionMode = 'default',
    status: 'completed' | 'cancelled' | 'failed' | 'expired' = 'completed',
  ): Promise<Run> {
    const run = await t.send((await t.createChat()).id, { permissionMode });

    return t.settle(run, status);
  }

  const hostMessages = async (chatId: string) =>
    (await t.fx.messages(chatId)).filter(
      ({ role, senderUserId }) => role === 'user' && senderUserId === null,
    );

  it.each([
    ['A message starts a Run after a completed Run', 'completed'],
    ['A message starts a Run after a Stop', 'cancelled'],
    ['A message starts a Run after a failed Run', 'failed'],
    ['A message starts a Run after an expired Run', 'expired'],
  ] as const)('%s', async (_scenario, status) => {
    const source = await t.sourceRun();
    const last = await recipient('default', status);

    const { item, startedRunId } = await t.write(source, last.chatId);

    const started = await t.latestRun(last.chatId);
    expect(await t.runsOf(last.chatId)).toHaveLength(2);
    expect(started).toMatchObject({
      id: startedRunId,
      kind: 'turn',
      status: 'queued',
      // A Chat-to-Chat message starts an agent Run, also for an owner Run.
      origin: 'agent',
      writeChainId: source.writeChainId,
      followUpAction: null,
      sourceRunId: null,
    });
    expect(source.origin).toBe('owner');
    expect(item).toMatchObject({
      state: 'delivered',
      deliveredMessageId: started.messageId,
      runId: started.id,
    });
    expect(await hostMessages(last.chatId)).toMatchObject([
      { id: started.messageId, parts: [] },
    ]);
    expect(await t.fx.harness.dispatch.jobState(started.id)).toBe('queued');
    // The source Run of Chat A is untouched.
    expect(await t.runsOf(source.chatId)).toEqual([source]);
  });

  it.each<[string, PermissionMode, PermissionMode, PermissionMode]>([
    [
      'A bypass writer does not raise a default Chat',
      'bypass',
      'default',
      'default',
    ],
    [
      'A default writer does not get the bypass of the recipient Chat',
      'default',
      'bypass',
      'default',
    ],
    ['A read-only Chat stays read-only', 'default', 'read-only', 'read-only'],
    ['Two bypass modes give bypass', 'bypass', 'bypass', 'bypass'],
  ])('%s', async (_scenario, writer, accepted, expected) => {
    const source = await t.sourceRun(writer);
    const { chatId } = await recipient(accepted);

    await t.write(source, chatId);

    expect((await t.latestRun(chatId)).permissionMode).toBe(expected);
  });

  it('A message-started Run does not change the owner-accepted mode', async () => {
    const { chatId } = await recipient('bypass');
    await t.write(await t.sourceRun('default'), chatId);
    const first = await t.latestRun(chatId);
    expect(first).toMatchObject({ origin: 'agent', permissionMode: 'default' });
    await t.settle(first, 'completed');

    await t.write(await t.sourceRun('bypass'), chatId);

    expect(await t.latestRun(chatId)).toMatchObject({
      origin: 'agent',
      permissionMode: 'bypass',
    });
  });

  it('An owner /compact sets the owner-accepted mode', async () => {
    const { chatId } = await recipient('default');
    await t.settle(await t.compact(chatId, 'bypass'), 'completed');

    await t.write(await t.sourceRun('bypass'), chatId);

    expect(await t.latestRun(chatId)).toMatchObject({
      origin: 'agent',
      permissionMode: 'bypass',
    });
  });

  /** Run `work` while the operator enables only these modes. */
  async function withEnabledModes<T>(
    modes: Array<PermissionMode>,
    work: () => Promise<T>,
  ): Promise<T> {
    const { tools } = t.service(InstanceConfigService).config;
    const before = tools.permissionModes;
    tools.permissionModes = modes;

    try {
      return await work();
    } finally {
      tools.permissionModes = before;
    }
  }

  it('A disabled bypass falls to default', async () => {
    const source = await t.sourceRun('bypass');
    const { chatId } = await recipient('bypass');

    await withEnabledModes(['default'], () => t.write(source, chatId));

    expect((await t.latestRun(chatId)).permissionMode).toBe('default');
  });

  it('A disabled read-only has no lower mode, and holds later messages', async () => {
    const source = await t.sourceRun('read-only');
    const later = await t.sourceRun('default');
    const last = await recipient('default');

    await withEnabledModes(['default'], async () => {
      const first = await t.write(source, last.chatId);
      const second = await t.write(later, last.chatId);

      expect(first.startedRunId).toBeUndefined();
      expect(second.startedRunId).toBeUndefined();
      expect(await t.pendingIds(last.chatId)).toEqual([
        first.item.id,
        second.item.id,
      ]);
    });

    expect((await t.latestRun(last.chatId)).id).toBe(last.id);
  });

  it('starts no Run while the model settings of the Chat are not valid', async () => {
    const source = await t.sourceRun();
    const last = await recipient();
    vi.spyOn(t.fx.harness.models, 'resolveSelection').mockImplementation(() => {
      throw new Error('The model left the catalog.');
    });

    const { item, startedRunId } = await t.write(source, last.chatId);

    expect(startedRunId).toBeUndefined();
    expect(await t.pendingIds(last.chatId)).toEqual([item.id]);
    expect((await t.latestRun(last.chatId)).id).toBe(last.id);
  });

  it('starts no Run in a Chat without an owner-accepted mode', async () => {
    const { id: chatId } = await t.createChat();

    const { item, startedRunId } = await t.write(await t.sourceRun(), chatId);

    expect(startedRunId).toBeUndefined();
    expect(await t.pendingIds(chatId)).toEqual([item.id]);
    expect(await t.runsOf(chatId)).toEqual([]);
  });

  it('uses the current model and effort of the recipient Chat', async () => {
    const source = await t.send((await t.createChat('low')).id);
    const chat = await t.createChat('high');
    const last = await t.settle(await t.send(chat.id), 'completed');
    // The owner picks another effort after the last Run of the Chat.
    await t.fx.db((tx) =>
      new ChatsRepository(tx).setModelSelection(chat.id, t.fx.userId, {
        selector: last.selector,
        effort: 'low',
        revision: 2,
      }),
    );

    await t.write(source, chat.id);

    expect(last.effort).toBe('high');
    expect(await t.latestRun(chat.id)).toMatchObject({
      origin: 'agent',
      modelId: chat.modelSelection?.selector,
      effort: 'low',
      selectionRevision: 2,
    });
    expect((await t.chatOf(chat.id)).modelSelection).toMatchObject({
      revision: 2,
    });
  });

  it('Round 4 releases round 3', async () => {
    const source = await t.sourceRun();
    const live = await t.send((await t.createChat()).id);
    const third = await t.write(source, live.chatId, 'round 3');
    expect(third.startedRunId).toBeUndefined();
    await t.settle(live, 'cancelled');
    expect(await t.runsOf(live.chatId)).toHaveLength(1);

    const fourth = await t.write(source, live.chatId, 'round 4');

    const started = await t.latestRun(live.chatId);
    expect(started.id).toBe(fourth.startedRunId);
    expect(await t.fx.itemState(third.item.id)).toMatchObject({
      state: 'delivered',
      runId: started.id,
    });
    // The result tells the writer that its own message waits.
    expect(fourth.item.state).toBe('pending');
    expect(await t.pendingIds(live.chatId)).toEqual([fourth.item.id]);
  });

  it('Two messages at once start one Run', async () => {
    const [first, second] = [await t.sourceRun(), await t.sourceRun()];
    const { chatId } = await recipient();
    let late: ReturnType<typeof t.write> | undefined;

    const early = await t.write(first, chatId, 'round 3', async () => {
      late = t.write(second, chatId, 'round 4');
      // It waits before it reads the Chat, so it sees what the first commits.
      await t.chatLockWaiter();
    });

    const waited = await late;

    expect(early.item).toMatchObject({
      state: 'delivered',
      runId: early.startedRunId,
    });
    expect(waited?.startedRunId).toBeUndefined();
    expect(waited?.item.state).toBe('pending');
    expect(await t.pendingIds(chatId)).toEqual([waited?.item.id]);
    expect((await t.runsOf(chatId)).map(({ status }) => status)).toEqual([
      'completed',
      'queued',
    ]);
  });

  it('A pending owner item prevents no start, and the pause of the queue stays', async () => {
    const source = await t.sourceRun();
    const live = await t.send((await t.createChat()).id);
    await t.send(live.chatId, { delivery: 'queue' });
    const [queued] = await t.pendingIds(live.chatId);
    await t.settle(live, 'cancelled');

    const { startedRunId } = await t.write(source, live.chatId);

    expect(startedRunId).toBeDefined();
    expect(await t.pendingIds(live.chatId)).toEqual([queued]);
    expect((await t.chatOf(live.chatId)).queuePausedAt).toBeInstanceOf(Date);
  });

  it('A stopped Chat holds a job notice, whose settings the Run does not take', async () => {
    const live = await t.send((await t.createChat()).id, {
      permissionMode: 'bypass',
    });

    const job = await t.startJob(live);
    await t.settle(live, 'cancelled');
    await t.settleJob(job);
    const [notice = ''] = await t.pendingIds(live.chatId);
    expect((await t.latestRun(live.chatId)).id).toBe(live.id);
    const source = await t.sourceRun('read-only');

    const { startedRunId } = await t.write(source, live.chatId);

    const started = await t.latestRun(live.chatId);
    expect(started).toMatchObject({
      id: startedRunId,
      origin: 'agent',
      permissionMode: 'read-only',
      // The chain of the message, not the chain of the job.
      writeChainId: source.writeChainId,
    });
    expect(await t.fx.itemState(notice)).toMatchObject({
      state: 'delivered',
      deliveredMessageId: started.messageId,
      runId: started.id,
    });
  });

  it('A job notice starts its Run before a message does, at the settlement of the job', async () => {
    const source = await t.sourceRun('default');

    const owner = await t.send((await t.createChat()).id, {
      permissionMode: 'bypass',
    });

    const job = await t.startJob(owner);
    await t.settle(owner, 'completed');

    // The message could not start when it arrived, and it could start now.
    const { item } = await withEnabledModes(['bypass'], () =>
      t.write(source, owner.chatId),
    );

    expect(await t.pendingIds(owner.chatId)).toEqual([item.id]);

    await t.settleJob(job);

    const notice = await t.latestRun(owner.chatId);
    expect(notice.id).not.toBe(owner.id);
    expect(notice).toMatchObject({
      origin: 'owner',
      permissionMode: 'bypass',
      writeChainId: owner.writeChainId,
    });
    expect(await t.pendingIds(owner.chatId)).toEqual([item.id]);

    await t.settle(notice, 'completed');

    const started = await t.latestRun(owner.chatId);
    expect(await t.fx.itemState(item.id)).toMatchObject({
      state: 'delivered',
      runId: started.id,
    });
    expect(started).toMatchObject({
      origin: 'agent',
      permissionMode: 'default',
    });
  });

  it('A failed enqueue leaves no trace', async () => {
    const source = await t.sourceRun();
    const last = await recipient();
    const before = await t.fx.messages(last.chatId);
    vi.spyOn(
      t.fx.harness.dispatch,
      'enqueueInTransaction',
    ).mockRejectedValueOnce(new Error('injected queue failure'));

    await expect(t.write(source, last.chatId)).rejects.toThrow(
      'injected queue failure',
    );

    expect(await t.pendingIds(last.chatId)).toEqual([]);
    expect(await t.fx.messages(last.chatId)).toEqual(before);
    expect(await t.runsOf(last.chatId)).toHaveLength(1);
    expect(await t.chainCount(source.writeChainId)).toBe(0);
  });

  it('The recipient Chat has a stuck Run', async () => {
    const source = await t.sourceRun();
    const { id: chatId } = await t.createChat();
    // A Run whose job never reached the queue: the queue cannot execute it.
    vi.spyOn(t.fx.harness.dispatch, 'dispatch').mockResolvedValueOnce();
    const { id } = await t.send(chatId);
    await t.fx.db((tx) => new RunsRepository(tx).markStarted(id, t.fx.userId));
    const stuck = await t.requireRun(id);
    expect(stuck.status).toBe('running_model');
    expect(await t.fx.harness.dispatch.jobState(id)).toBe('absent');

    const { item, startedRunId } = await t.write(source, chatId);

    expect(startedRunId).toBeUndefined();
    expect(await t.pendingIds(chatId)).toEqual([item.id]);
    expect(await t.runsOf(chatId)).toEqual([stuck]);
  });

  it('A message arrives during a quota wait', async () => {
    const source = await t.sourceRun();
    const live = await t.send((await t.createChat()).id);

    const claimed = await t.fx.db((tx) =>
      new RunsRepository(tx).markStarted(live.id, t.fx.userId),
    );

    const later = new Date(Date.now() + 86_400_000).toISOString();

    await t.service(RunWaitService).suspendForQuota({
      runId: live.id,
      chatId: live.chatId,
      userId: t.fx.userId,
      attemptId: claimed?.activeAttemptId ?? '',
      awaiting: {
        kind: 'quota',
        failureClass: 'quota_exhausted',
        resetsAt: later,
        wakeAt: later,
        resumeAt: 'request',
        waitCount: 1,
      },
      parts: [],
      steps: {},
    });
    const waiting = await t.requireRun(live.id);
    expect(waiting.status).toBe('awaiting_quota');

    const { item, startedRunId } = await t.write(source, live.chatId);

    expect(startedRunId).toBeUndefined();
    expect(await t.requireRun(live.id)).toEqual(waiting);
    expect(await t.pendingIds(live.chatId)).toEqual([item.id]);
  });

  it('The message that started a Run does not return after a failure at pickup', async () => {
    const { chatId } = await recipient();
    const { item } = await t.write(await t.sourceRun(), chatId);

    await t.settle(await t.latestRun(chatId), 'failed');

    expect(await t.pendingIds(chatId)).toEqual([]);
    expect(await t.fx.itemState(item.id)).toMatchObject({ state: 'delivered' });
  });

  it('A Continue starts a new write chain, and an owner Run', async () => {
    const source = await t.sourceRun();
    await t.setChainCount(source.writeChainId, 100);
    const { chatId } = await recipient();
    await t.write(source, chatId);
    const started = await t.latestRun(chatId);
    expect(await t.chainCount(started.writeChainId)).toBe(100);
    await t.storePartialReply(started);
    await t.settle(started, 'failed');

    const continued = await t.followUp(started, 'continue');

    expect(continued.origin).toBe('owner');
    expect(await t.chainCount(continued.writeChainId)).toBe(0);
  });

  it('An unarchived Chat keeps its pending message', async () => {
    const live = await t.send((await t.createChat()).id);
    const { item } = await t.write(await t.sourceRun(), live.chatId);
    await t.settle(live, 'cancelled');

    const archive = (archived: boolean) =>
      t.fx.db((tx) =>
        new ChatsRepository(tx).update(live.chatId, t.fx.userId, { archived }),
      );

    await archive(true);
    const chat = await t.chatOf(live.chatId);

    expect(
      await t.fx.db((tx) => t.service(MessageRunService).startOldest(tx, chat)),
    ).toBeUndefined();

    await archive(false);

    expect(await t.pendingIds(live.chatId)).toEqual([item.id]);
    expect(await t.runsOf(live.chatId)).toHaveLength(1);
  });

  describe('another owner', () => {
    /** A Chat of the first owner that a message of its own could start now. */
    async function startableChat() {
      const source = await t.sourceRun();
      const live = await t.send((await t.createChat()).id);
      const { item } = await t.write(source, live.chatId);
      await t.settle(live, 'cancelled');
      const other = await createUser(t.fx.harness.db, 'message-other');

      return { source, item, other, chat: await t.chatOf(live.chatId) };
    }

    const asOther = <T>(other: string, work: (tx: Db) => Promise<T>) =>
      t.fx.harness.tenantDb.runAs(other, work);

    const outcome = (work: Promise<unknown>) =>
      work.then(
        (value) => value,
        () => 'refused',
      );

    it('admits and starts nothing in the Chat', async () => {
      const { source, item, other, chat } = await startableChat();
      const service = t.service(MessageRunService);
      const before = await t.fx.messages(chat.id);
      const sender = { id: source.chatId, title: null };

      const attempts: Array<
        (tx: Db) => Promise<ChatDelivery | AdmittedMessage | undefined>
      > = [
        // The row of the Chat, under another identity and under a forged owner.
        (tx: Db) => service.startOldest(tx, chat),
        (tx: Db) => service.startOldest(tx, { ...chat, ownerUserId: other }),
        (tx: Db) => service.admit(tx, { chat, sender, source, body: 'x' }),
        (tx: Db) =>
          service.admit(tx, {
            chat: { ...chat, ownerUserId: other },
            sender,
            source,
            body: 'x',
          }),
      ];

      const outcomes: Array<unknown> = [];

      for (const attempt of attempts)
        outcomes.push(await outcome(asOther(other, attempt)));

      expect(outcomes).toEqual([undefined, undefined, 'refused', 'refused']);
      expect(await t.pendingIds(chat.id)).toEqual([item.id]);
      expect(await t.fx.messages(chat.id)).toEqual(before);
      expect(await t.runsOf(chat.id)).toHaveLength(1);

      // The same Chat starts for its owner, so only the identity refused.
      expect(
        await t.fx.db((tx) => service.startOldest(tx, chat)),
      ).toMatchObject({ id: item.id, state: 'delivered' });
    });

    it('A transaction without an identity starts nothing', async () => {
      const { item, chat } = await startableChat();
      const { db } = t.fx.harness;

      expect(
        await db.transaction((tx) =>
          t.service(MessageRunService).startOldest(tx, chat),
        ),
      ).toBeUndefined();
      expect(await t.pendingIds(chat.id)).toEqual([item.id]);
    });

    it('reads no owner-accepted mode', async () => {
      const { other, chat } = await startableChat();

      const modeAs = (identity: string, ownerUserId: string) =>
        asOther(identity, (tx) =>
          latestOwnerMode(tx, { chatId: chat.id, ownerUserId }),
        );

      expect(await modeAs(t.fx.userId, t.fx.userId)).toBe('default');
      expect(await modeAs(t.fx.userId, other)).toBeUndefined();
      expect(await modeAs(other, t.fx.userId)).toBeUndefined();
      expect(await modeAs(other, other)).toBeUndefined();
    });

    it('locks no pending message', async () => {
      const { item, other, chat } = await startableChat();

      const lockAs = (identity: string, owner: string) =>
        asOther(identity, (tx) =>
          new ChatMessageDeliveriesRepository(tx).lockFirstPending(
            chat.id,
            owner,
          ),
        );

      expect((await lockAs(t.fx.userId, t.fx.userId))?.id).toBe(item.id);
      expect(await lockAs(t.fx.userId, other)).toBeUndefined();
      expect(await lockAs(other, t.fx.userId)).toBeUndefined();
      expect(await lockAs(other, other)).toBeUndefined();
    });
  });
});

describe('a message-started Run at its worker', () => {
  const MACHINE = 'message-run-host';

  const t = useChatMessageRunsFixture('message-worker', {
    runsConcurrency: 1,
    localMachine: MACHINE,
    allowedTools: ['read', 'enter_workspace'],
  });

  afterEach(() => vi.restoreAllMocks());

  it('The sender Chat has another Workspace', async () => {
    /** A Chat bound to a repository of its own, with a completed owner Run. */
    async function boundChat(repository: string) {
      const chat = await t.createChat();
      const root = join(t.fx.directory, repository);
      await mkdir(root, { recursive: true });
      await writeFile(join(root, 'name.txt'), `repository ${repository}\n`);
      // The owner Run binds the Chat, as a model does.
      t.fx.harness.models.register(chat.modelSelection?.selector ?? '', {
        kind: 'step-script',
        steps: [
          call('enter', 'enter_workspace', { path: root }),
          answer('entered'),
        ],
      });

      const run = await t.send(chat.id);
      await t.fx.terminal(run.id);

      return run;
    }

    const source = await boundChat('X');
    const { chatId, modelId } = await boundChat('Y');
    const bound = await t.chatOf(chatId);
    expect(bound.workspaceRoot).toContain('/Y');
    t.fx.harness.models.register(modelId, {
      kind: 'step-script',
      steps: [call('where', 'read', { path: 'name.txt' }), answer('done')],
    });

    const { startedRunId = '' } = await t.write(source, chatId);

    expect(await t.fx.terminal(startedRunId)).toMatchObject({
      status: 'completed',
      modelId,
    });

    const read = (await t.fx.events(startedRunId)).find(
      ({ eventType }) => eventType === 'tool.completed',
    );

    expect(JSON.stringify(read?.payload)).toContain('repository Y');
    expect(JSON.stringify(read?.payload)).not.toContain('repository X');
  });

  it('A stopped Chat holds a job notice', async () => {
    const { id: chatId } = await t.createChat();
    // The owner stops the Run before a worker takes it.
    vi.spyOn(t.fx.harness.dispatch, 'dispatch').mockResolvedValueOnce();
    const stopped = await t.send(chatId);
    const job = await t.startJob(stopped);
    await t.settle(stopped, 'cancelled');
    await t.settleJob(job);
    const source = await t.sourceRun();

    const { startedRunId = '' } = await t.write(source, chatId);

    const run = await t.fx.terminal(startedRunId);
    expect(run.status).toBe('completed');

    const host = (await t.fx.messages(chatId)).find(
      ({ id }) => id === run.messageId,
    );

    expect(
      host?.parts
        .filter(isContextItemPart)
        .map(({ data }) => data.producer)
        .filter((producer) => ['job', 'chat-message'].includes(producer)),
    ).toEqual(['job', 'chat-message']);
    expect(
      await t.fx.db((tx) =>
        new ChatDeliveriesRepository(tx).listPending(chatId, t.fx.userId),
      ),
    ).toEqual([]);
  });
});
