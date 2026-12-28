/**
 * What a live Run does with a pending Chat-to-Chat message when it looks for
 * pending items (chat-messaging, run-steering): at a step boundary and at its
 * final answer, on the real worker against Postgres and pg-boss.
 *
 * Needs TEST_DATABASE_URL; run by `test:integration`.
 */

import { toRunUserMessage } from '../chats/chat-message-parts';
import { isContextItemPart } from '../chats/context-item';
import { type ChatDelivery, type Run } from '../db/schema';
import { type PermissionMode } from '../db/schema/permission-mode';
import { InstanceConfigService } from '../instance-config/instance-config.service';
import { useChatMessageRunsFixture } from '../testing/chat-message-runs.test-fixture';
import { answer, call, flatten } from '../testing/run-segments.test-fixture';
import { type ScriptedStep } from '../testing/scripted-model-step';
import { dispatchRun } from '../testing/worker-harness';
import { deliverPendingSteering } from './control/segment-delivery';
import { RunsRepository } from './runs-repository';

if (!process.env['TEST_DATABASE_URL']) {
  throw new Error(
    'chat-message-delivery.integration.test.ts requires TEST_DATABASE_URL; run it with `pnpm --filter api test:integration`.',
  );
}

vi.setConfig({ testTimeout: 90_000 });

describe('a Chat-to-Chat message for a live Run', () => {
  const t = useChatMessageRunsFixture('message-delivery', {
    runsConcurrency: 1,
    localMachine: 'message-delivery-host',
    allowedTools: ['read'],
  });

  afterEach(() => vi.restoreAllMocks());

  /** One tool call, so that the Run has a step boundary, then an answer. */
  const toolStep = (): Array<ScriptedStep> => [
    call('look', 'read', { path: t.fx.directory }),
    answer('the last reply'),
  ];

  /**
   * An owner Run of Chat B, while `during` writes in its first model request.
   * `prompts` holds the requests of that Run and of the Runs that follow it.
   */
  async function liveRun(
    steps: ReadonlyArray<ScriptedStep>,
    during: (chatId: string) => Promise<void>,
    permissionMode: PermissionMode = 'default',
  ) {
    const chat = await t.createChat();
    let first = true;

    t.fx.harness.models.register(chat.modelSelection?.selector ?? '', {
      kind: 'step-script',
      steps,
      beforeStep: async () => {
        if (!first) return;
        first = false;
        await during(chat.id);
      },
    });
    const before = t.fx.harness.models.prompts.length;
    const admitted = await t.send(chat.id, { permissionMode });

    return {
      chatId: chat.id,
      admitted,
      run: await t.fx.terminal(admitted.id),
      prompts: () =>
        t.fx.harness.models.prompts
          .slice(before)
          .map((prompt) => flatten(prompt).join('\n')),
    };
  }

  /** The source Run has ended, so the one worker is free for Chat B. */
  async function endedSource(permissionMode: PermissionMode) {
    const source = await t.sourceRun(permissionMode);
    await t.fx.terminal(source.id);

    return source;
  }

  const deliveriesOf = async (run: Run) =>
    (await t.fx.events(run.id))
      .filter(({ eventType }) => eventType === 'run.delivered')
      .map(({ payload }) => payload);

  const stateOf = (item: ChatDelivery) => t.fx.itemState(item.id);

  /** The bodies of the `chat-message` items of one message. */
  async function itemsOf(chatId: string, messageId: string | null) {
    const message = (await t.fx.messages(chatId)).find(
      ({ id }) => id === messageId,
    );

    return (message?.parts ?? [])
      .filter(isContextItemPart)
      .filter(({ data }) => data.producer === 'chat-message')
      .map(({ data }) => data.payload);
  }

  it('A bypass writer steers a default Run, with one host message for the boundary', async () => {
    const source = await endedSource('bypass');
    const items: Array<ChatDelivery> = [];

    const { chatId, admitted, run, prompts } = await liveRun(
      toolStep(),
      async (recipient) => {
        const { writeChainId } = await t.latestRun(recipient);
        await t.setChainCount(writeChainId, 3);

        for (const body of ['round 3', 'round 4']) {
          items.push((await t.write(source, recipient, body)).item);
        }
      },
    );

    // The boundary stored one host message with both items in their order.
    const host = (await t.fx.messages(chatId)).find(
      ({ id }) => id === run.messageId,
    );

    expect(host).toMatchObject({ role: 'user', senderUserId: null });
    expect(await itemsOf(chatId, run.messageId)).toMatchObject([
      { body: 'round 3', senderChatId: source.chatId, relation: 'joined' },
      { body: 'round 4', senderChatId: source.chatId, relation: 'joined' },
    ]);

    for (const item of items) {
      expect(await stateOf(item)).toMatchObject({
        state: 'delivered',
        deliveredMessageId: run.messageId,
        runId: run.id,
      });
    }

    expect(await deliveriesOf(run)).toEqual([
      expect.objectContaining({
        cause: 'chat',
        messageId: run.messageId,
        deliveryIds: items.map(({ id }) => id),
      }),
    ]);
    expect(prompts()).toHaveLength(2);
    expect(prompts()[1]).toMatch(/round 3[\s\S]*round 4/u);
    expect(
      (await t.fx.transcript(chatId)).map(({ role, status }) => ({
        role,
        status,
      })),
    ).toEqual([
      { role: 'user', status: undefined },
      { role: 'assistant', status: 'completed' },
      { role: 'user', status: undefined },
      { role: 'assistant', status: 'completed' },
    ]);

    // A message joins an owner Run and changes nothing of it.
    const { origin, writeChainId, modelId, effort, permissionMode } = admitted;
    expect(run).toMatchObject({
      status: 'completed',
      origin,
      writeChainId,
      modelId,
      effort,
      permissionMode,
    });
    expect(origin).toBe('owner');
    expect(await t.chainCount(writeChainId)).toBe(3);
  });

  it('gives each long body of one boundary an artifact of its own', async () => {
    const source = await endedSource('default');

    const { chatId, run } = await liveRun(toolStep(), async (recipient) => {
      for (const body of ['a', 'b'])
        await t.write(source, recipient, body.repeat(20_000));
    });

    expect(
      (await itemsOf(chatId, run.messageId)).map(
        ({ artifactLocator }) => artifactLocator,
      ),
    ).toEqual(['artifact://write-1', 'artifact://write-2']);
  });

  it('A message joins the Run of a job notice', async () => {
    const source = await endedSource('default');
    const chat = await t.createChat();
    await t.fx.terminal((await t.send(chat.id)).id);
    const { startedRunId = '' } = await t.write(source, chat.id, 'round 3');
    const started = await t.fx.terminal(startedRunId);
    const job = await t.startJob(started);
    let first = true;

    t.fx.harness.models.register(started.modelId, {
      kind: 'step-script',
      steps: [answer('done')],
      beforeStep: async () => {
        if (!first) return;
        first = false;
        await t.write(source, chat.id, 'round 4');
      },
    });
    await t.settleJob(job);

    const notice = await t.fx.terminal((await t.latestRun(chat.id)).id);

    expect(notice).toMatchObject({ origin: 'agent', status: 'completed' });
    expect(notice.id).not.toBe(started.id);
    expect(await itemsOf(chat.id, started.messageId)).toMatchObject([
      { body: 'round 3', relation: 'started' },
    ]);
    expect(await itemsOf(chat.id, notice.messageId)).toMatchObject([
      { body: 'round 4', relation: 'joined' },
    ]);
  });

  it('A Run fails before it sends a joined message', async () => {
    const source = await endedSource('default');
    const chat = await t.createChat();
    // No worker takes this Run: the test drives its boundary and its end.
    vi.spyOn(t.fx.harness.dispatch, 'dispatch').mockResolvedValueOnce();
    const failing = await t.send(chat.id);

    const claimed = await t.fx.db((tx) =>
      new RunsRepository(tx).markStarted(failing.id, t.fx.userId),
    );

    const { item } = await t.write(source, chat.id, 'round 3');

    const delivery = await t.fx.db((tx) =>
      deliverPendingSteering(tx, {
        run: { runId: failing.id, userId: t.fx.userId },
        attemptId: claimed?.activeAttemptId ?? '',
        deadWorkerAfterSeconds: 60,
        models: [],
      }),
    );

    expect(delivery.kind).toBe('delivered');
    expect((await stateOf(item))?.state).toBe('delivered');
    const later = await t.write(source, chat.id, 'round 4');

    await t.settle(failing, 'failed');

    expect(await t.pendingIds(chat.id)).toEqual([item.id, later.item.id]);
    expect(await t.runsOf(chat.id)).toHaveLength(1);
    expect(JSON.stringify(await t.fx.messages(chat.id))).not.toContain(
      'round 3',
    );

    await t.fx.terminal((await t.send(chat.id)).id);

    const stored = (await t.fx.messages(chat.id)).flatMap(({ parts }) =>
      parts.filter(isContextItemPart).map(({ data }) => data.payload['body']),
    );

    expect(stored.filter((body) => body !== undefined)).toEqual([
      'round 3',
      'round 4',
    ]);
  });

  /** Chat B whose stopped Run left a message pending. */
  async function stoppedWithMessage() {
    const source = await endedSource('default');
    const chat = await t.createChat();
    vi.spyOn(t.fx.harness.dispatch, 'dispatch').mockResolvedValueOnce();
    const stopped = await t.send(chat.id);
    const { item } = await t.write(source, chat.id, 'round 3');
    await t.settle(stopped, 'cancelled');

    return { chatId: chat.id, stopped, item };
  }

  it('An owner send takes a pending message', async () => {
    const { chatId } = await stoppedWithMessage();

    const run = await t.fx.terminal((await t.send(chatId)).id);

    expect(await itemsOf(chatId, run.messageId)).toMatchObject([
      { body: 'round 3', relation: 'joined' },
    ]);
    expect(
      flatten(t.fx.harness.models.prompts.at(-1) ?? []).join('\n'),
    ).toMatch(/round 3[\s\S]*owner text$/u);
    // It took the message at its start and not at a boundary.
    expect(await deliveriesOf(run)).toEqual([]);
  });

  it('A Regenerate takes a pending message at its first boundary', async () => {
    const { chatId, stopped, item } = await stoppedWithMessage();

    const admitted = await t.followUp(stopped, 'regenerate');
    expect(await t.pendingIds(chatId)).toEqual([item.id]);
    const [message] = await t.fx.messages(chatId);

    if (!message) throw new Error('The stopped turn has no message.');

    await dispatchRun({
      queue: t.fx.harness.queue,
      runId: admitted.id,
      chatId,
      modelId: admitted.modelId,
      userId: t.fx.userId,
      userMessage: toRunUserMessage(message),
    });
    const run = await t.fx.terminal(admitted.id);

    expect(run.status).toBe('completed');
    expect(await deliveriesOf(run)).toMatchObject([
      { cause: 'chat', deliveryIds: [item.id] },
    ]);
    expect(await itemsOf(chatId, stopped.messageId)).toEqual([]);
    expect(await itemsOf(chatId, run.messageId)).toMatchObject([
      { body: 'round 3', relation: 'joined' },
    ]);
  });

  it('A message and an owner steer share a boundary', async () => {
    const source = await endedSource('default');

    const { chatId, run, prompts } = await liveRun(
      toolStep(),
      async (recipient) => {
        await t.fx.storeItems(recipient, ['the owner steer']);
        await t.write(source, recipient, 'round 3');
      },
    );

    const message = (await t.fx.messages(chatId)).find(
      ({ id }) => id === run.messageId,
    );

    expect(message?.senderUserId).toBe(t.fx.userId);
    expect(message?.parts.at(-1)).toEqual({
      type: 'text',
      text: 'the owner steer',
    });
    expect(await itemsOf(chatId, run.messageId)).toMatchObject([
      { body: 'round 3' },
    ]);
    expect(await deliveriesOf(run)).toMatchObject([{ cause: 'steer' }]);
    expect(prompts()[1]).toMatch(/round 3[\s\S]*the owner steer/u);
  });

  it('A message arrives during the final answer of the model', async () => {
    const source = await endedSource('default');

    const { chatId, run, prompts } = await liveRun(
      [answer('the last reply'), answer('after the message')],
      async (recipient) => {
        await t.write(source, recipient, 'round 3');
      },
    );

    expect(run.status).toBe('completed');
    expect(await t.runsOf(chatId)).toHaveLength(1);
    expect(await deliveriesOf(run)).toMatchObject([{ cause: 'chat' }]);
    expect(prompts()).toHaveLength(2);
    expect(prompts()[1]).toContain('round 3');
    expect(await t.fx.lines(chatId)).toEqual([
      'user:owner text',
      'assistant:the last reply',
      'user:',
      'assistant:after the message',
    ]);
  });

  it('A held pair lets the Run complete', async () => {
    const low = await endedSource('default');
    const high = await endedSource('bypass');
    const items: Array<ChatDelivery> = [];

    const { chatId, run, prompts } = await liveRun(
      toolStep(),
      async (recipient) => {
        for (const [source, body] of [
          [low, 'low body'],
          [high, 'high body'],
        ] as const) {
          items.push((await t.write(source, recipient, body)).item);
        }

        // It must not hold back the steer of the owner.
        await t.fx.storeItems(recipient, ['the owner steer']);
      },
      'bypass',
    );

    expect(run.status).toBe('completed');
    expect(await deliveriesOf(run)).toMatchObject([{ cause: 'steer' }]);
    expect(await itemsOf(chatId, run.messageId)).toEqual([]);

    const [older, later] = items;

    if (!older || !later) throw new Error('The Run got no message.');

    const started = await t.fx.terminal((await stateOf(older))?.runId ?? '');

    expect(started).toMatchObject({
      origin: 'agent',
      permissionMode: 'default',
    });
    expect(started.id).not.toBe(run.id);
    // The later message is eligible for that Run and joins it.
    expect(await stateOf(later)).toMatchObject({
      state: 'delivered',
      runId: started.id,
    });
    expect(prompts().slice(0, 2).join('\n')).not.toMatch(/low body|high body/u);
    expect(prompts()[2]).toContain('low body');
  });

  it('A worker lowers the mode of the live Run', async () => {
    const source = await endedSource('default');
    const chat = await t.createChat();
    vi.spyOn(t.fx.harness.dispatch, 'dispatch').mockResolvedValueOnce();
    const queued = await t.send(chat.id, { permissionMode: 'bypass' });

    const [message] = await t.fx.messages(chat.id);

    if (!message) throw new Error('The send stored no message.');

    const { tools } = t.service(InstanceConfigService).config;
    const before = tools.permissionModes;
    tools.permissionModes = ['default'];
    let item: ChatDelivery | undefined;

    try {
      const { prompts } = await t.fx.launch(
        {
          chatId: chat.id,
          runId: queued.id,
          modelId: queued.modelId,
          userMessage: toRunUserMessage(message),
        },
        toolStep(),
        async () => {
          item ??= (await t.write(source, chat.id, 'low body')).item;
        },
      );

      const run = await t.fx.terminal(queued.id);
      const reply = (await t.fx.transcript(chat.id)).at(1);

      expect(run).toMatchObject({
        status: 'completed',
        permissionMode: 'bypass',
      });
      expect(reply?.role).toBe('assistant');
      // A reply records only `bypass`: this worker did not use it.
      expect(reply?.usage).not.toHaveProperty('permissionMode');
      expect(await deliveriesOf(run)).toEqual([]);
      expect(prompts().slice(0, 2).flat().join('\n')).not.toContain('low body');
    } finally {
      tools.permissionModes = before;
    }
  });
});
