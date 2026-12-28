/**
 * A fallback relay and a failure notice on their way to the model
 * (chat-messaging), on the production services against Postgres and pg-boss.
 * No path of this layer sends one, so each case stores it through
 * `MessageRunService.admit`, as the writer stores a written message.
 *
 * Needs TEST_DATABASE_URL; run by `test:integration`.
 */

import { randomUUID } from 'node:crypto';

import { isRecord } from '@workspace/runtime-safety';

import { isContextItemPart } from '../chats/context-item';
import { type Run } from '../db/schema';
import { type PermissionMode } from '../db/schema/permission-mode';
import { useChatMessageRunsFixture } from '../testing/chat-message-runs.test-fixture';
import { answer, call, flatten } from '../testing/run-segments.test-fixture';
import { type ScriptedStep } from '../testing/scripted-model-step';
import { ArtifactsRepository } from '../tools/artifacts';

if (!process.env['TEST_DATABASE_URL']) {
  throw new Error(
    'chat-reply-item.integration.test.ts requires TEST_DATABASE_URL; run it with `pnpm --filter api test:integration`.',
  );
}

vi.setConfig({ testTimeout: 90_000 });

/** 50,000 characters in lines of 50, so a read can select the last one. */
const LONG_REPLY = Array.from({ length: 1000 }, (_, index) =>
  `line ${index + 1} `.padEnd(49, '.'),
)
  .join('\n')
  .padEnd(50_000, '.');

const relay = (body: string, replySeq: number) => ({
  kind: 'relay' as const,
  body,
  answersDeliveryId: randomUUID(),
  replySeq,
});

const failure = () => ({
  kind: 'failure' as const,
  answersDeliveryId: randomUUID(),
  endedRunStatus: 'expired' as const,
});

describe('an answer to the Chat that wrote first', () => {
  const t = useChatMessageRunsFixture('reply-item', {
    runsConcurrency: 1,
    localMachine: 'reply-item-host',
    allowedTools: ['read', 'write'],
  });

  /** A Chat with this script of its model, after one owner Run. */
  async function endedRun(
    steps: ReadonlyArray<ScriptedStep>,
    permissionMode: PermissionMode = 'default',
  ): Promise<Run> {
    const chat = await t.createChat();

    t.fx.harness.models.register(chat.modelSelection?.selector ?? '', {
      kind: 'step-script',
      steps,
    });

    return t.fx.terminal((await t.send(chat.id, { permissionMode })).id);
  }

  /** The requests that the models got after `before` of them. */
  const promptsSince = (before: number) =>
    t.fx.harness.models.prompts
      .slice(before)
      .map((prompt) => flatten(prompt).join('\n'));

  /** The `chat-message` items of the message that `run` ended on. */
  async function itemsOf(run: Run) {
    const message = (await t.fx.messages(run.chatId)).find(
      ({ id }) => id === run.messageId,
    );

    return (message?.parts ?? [])
      .filter(isContextItemPart)
      .map(({ data }) => data)
      .filter(({ producer }) => producer === 'chat-message');
  }

  it('A long fallback relay starts a Run in a Chat with no live Run, and its locator gives the full reply', async () => {
    const source = await endedRun([answer(LONG_REPLY)], 'read-only');

    const reply = (await t.fx.messages(source.chatId)).find(
      ({ role }) => role === 'assistant',
    );

    if (!reply) throw new Error('The source Run stored no reply.');

    const locator = `chat://${source.chatId}/${reply.seq}`;

    const { chatId, modelId } = await endedRun([answer('the owner turn')]);

    t.fx.harness.models.register(modelId, {
      kind: 'step-script',
      steps: [
        call('read-tail', 'read', { path: `${locator}:L1000` }),
        answer('read it'),
      ],
    });

    const before = t.fx.harness.models.prompts.length;

    const { item, startedRunId } = await t.deliver(
      source,
      chatId,
      relay(LONG_REPLY, reply.seq),
    );

    const run = await t.fx.terminal((await t.latestRun(chatId)).id);

    expect(run).toMatchObject({
      id: startedRunId,
      status: 'completed',
      origin: 'agent',
      // The lower of the mode of the source Run and the mode of this Chat.
      permissionMode: 'read-only',
      writeChainId: source.writeChainId,
    });
    expect(await t.fx.itemState(item.id)).toMatchObject({
      state: 'delivered',
      runId: run.id,
    });

    const [stored, ...others] = await itemsOf(run);

    expect(others).toEqual([]);
    expect(stored?.payload).toMatchObject({
      kind: 'relay',
      relation: 'started',
      senderChatId: source.chatId,
      sourceRunId: source.id,
      body: LONG_REPLY.slice(0, 16_000),
      replyLocator: locator,
    });
    // The model received the stored text.
    expect(promptsSince(before)[0]).toContain(stored?.text);
    expect(stored?.text).toContain(`The full reply is at ${locator}.`);
    expect(stored?.text).not.toContain('To write back');
    expect(
      await t.fx.db((tx) => new ArtifactsRepository(tx).listChat(chatId)),
    ).toEqual([]);

    const completed = (await t.fx.events(run.id))
      .filter(({ eventType }) => eventType === 'tool.completed')
      .map(({ payload }) => payload)
      .find(
        (payload) => isRecord(payload) && payload['toolCallId'] === 'read-tail',
      );

    expect(completed).toMatchObject({ status: 'success' });
    expect(JSON.stringify(completed)).toContain('line 1000 ');
  });

  it('A failure notice starts a Run in a Chat with no live Run', async () => {
    const source = await endedRun([answer('partial')]);
    const { chatId } = await endedRun([answer('the owner turn')]);
    const before = t.fx.harness.models.prompts.length;

    const { startedRunId } = await t.deliver(source, chatId, failure());

    const run = await t.fx.terminal((await t.latestRun(chatId)).id);

    expect(run).toMatchObject({
      id: startedRunId,
      status: 'completed',
      origin: 'agent',
    });

    const [stored, ...others] = await itemsOf(run);

    expect(others).toEqual([]);
    expect(stored?.payload).toMatchObject({
      kind: 'failure',
      relation: 'started',
      sourceRunId: source.id,
      endedRunStatus: 'expired',
    });
    expect(promptsSince(before)[0]).toContain(stored?.text);
    expect(stored?.text).toContain('This notice started this Run.');
  });

  it('A failure notice joins a live Run at its step boundary', async () => {
    const source = await endedRun([answer('partial')]);
    const chat = await t.createChat();
    let first = true;

    t.fx.harness.models.register(chat.modelSelection?.selector ?? '', {
      kind: 'step-script',
      steps: [
        call('look', 'read', { path: t.fx.directory }),
        answer('the last reply'),
      ],
      beforeStep: async () => {
        if (!first) return;
        first = false;
        await t.deliver(source, chat.id, failure());
      },
    });

    const before = t.fx.harness.models.prompts.length;
    const run = await t.fx.terminal((await t.send(chat.id)).id);

    expect(run.status).toBe('completed');
    expect(await t.runsOf(chat.id)).toHaveLength(1);

    const [stored, ...others] = await itemsOf(run);

    expect(others).toEqual([]);
    expect(stored?.payload).toEqual({
      kind: 'failure',
      senderChatId: source.chatId,
      sourceRunId: source.id,
      relation: 'joined',
      title: 'Chat reply-item',
      endedRunStatus: 'expired',
    });
    expect(promptsSince(before)[1]).toContain(stored?.text);
    expect(stored?.text).not.toContain('<chat-message>');
  });
});

describe('a pending answer', () => {
  const t = useChatMessageRunsFixture('reply-pending');

  it('The owner withdraws a fallback relay and a failure notice', async () => {
    // A live Run of a higher mode takes neither.
    const source = await t.sourceRun('read-only');
    const live = await t.send((await t.createChat()).id);
    const { chatId } = live;

    const ids: Array<string> = [];

    for (const content of [relay('Done', 2), failure()]) {
      const { item, delivery } = await t.deliver(source, chatId, content);
      expect(delivery).toBe('queued');
      ids.push(item.id);
    }

    expect(await t.pendingIds(chatId)).toEqual(ids);

    for (const id of ids) await t.withdraw(chatId, id);

    expect(await t.pendingIds(chatId)).toEqual([]);
    await t.settle(live, 'completed');
    expect((await t.runsOf(chatId)).map(({ id }) => id)).toEqual([live.id]);
  });
});
