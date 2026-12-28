/**
 * `write` on a Chat locator through the whole model loop (chat-messaging): the
 * scripted model calls the tool, the runner admits it, and the worker's writer
 * sends the message. `chat-writer.integration.test.ts` holds each refusal and
 * its footprint at the tool.
 *
 * Needs TEST_DATABASE_URL; run by `test:integration`.
 */

import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';

import { isRecord, type UnknownRecord } from '@workspace/runtime-safety';
import { asc, eq } from 'drizzle-orm';

import { toRunUserMessage } from '../chats/chat-message-parts';
import { isContextItemPart } from '../chats/context-item';
import { SharedChatsController } from '../chats/shared-chats.controller';
import { ChatsRepository, MessagesRepository } from '../chats/chats-repository';
import {
  chatDeliveries,
  chats,
  type Chat,
  type Run,
  type WorkspacePin,
} from '../db/schema';
import { type PermissionMode } from '../db/schema/permission-mode';
import { ProviderFailure } from '../models/provider-failure';
import { useChatMessageRunsFixture } from '../testing/chat-message-runs.test-fixture';
import { answer, call, flatten } from '../testing/run-segments.test-fixture';
import {
  type ScriptedStep,
  type ScriptedStepPart,
} from '../testing/scripted-model-step';
import { createUser, dispatchRun } from '../testing/worker-harness';
import { RunEventsRepository, RunsRepository } from './runs-repository';

if (!process.env['TEST_DATABASE_URL']) {
  throw new Error(
    'chat-write-tool.integration.test.ts requires TEST_DATABASE_URL; run it with `pnpm --filter api test:integration`.',
  );
}

vi.setConfig({ testTimeout: 90_000 });

type Fixture = ReturnType<typeof useChatMessageRunsFixture>;

type Steps = ReadonlyArray<ScriptedStep>;

const BODY = 'Review round 3';

const modelOf = (chat: Chat) => chat.modelSelection?.selector ?? '';

/**
 * The next Run of the Chat plays `steps`, and each later Run only answers: a
 * script restarts for every Run, so a scripted write would repeat.
 */
function script(
  t: Fixture,
  chat: Chat,
  steps: Steps,
  during?: (stepIndex: number) => Promise<void>,
) {
  const { models } = t.fx.harness;

  models.register(modelOf(chat), {
    kind: 'step-script',
    steps,
    beforeStep: async (stepIndex) => {
      if (stepIndex === 0)
        models.register(modelOf(chat), {
          kind: 'step-script',
          steps: [answer('noted'), answer('noted')],
        });
      await during?.(stepIndex);
    },
  });
}

/** The Run of a new owner message, after it ended. The message names it: a
 *  message that came back can already have started a later Run. */
async function ownerRun(
  t: Fixture,
  chatId: string,
  permissionMode: PermissionMode = 'default',
): Promise<Run> {
  const messageId = randomUUID();
  await t.send(chatId, { messageId, permissionMode });
  const run = (await t.runsOf(chatId)).find((r) => r.messageId === messageId);

  if (!run) throw new Error(`Chat ${chatId} has no Run for the message.`);

  return t.fx.terminal(run.id);
}

/** An idle Chat in which the owner started a `default` Run. */
async function idleChat(t: Fixture): Promise<Chat> {
  const chat = await t.createChat();
  await ownerRun(t, chat.id);

  return chat;
}

/** The Chat-to-Chat messages that a Chat got, oldest first. */
const receivedIn = (t: Fixture, chatId: string) =>
  t.fx.db((tx) =>
    tx
      .select()
      .from(chatDeliveries)
      .where(eq(chatDeliveries.chatId, chatId))
      .orderBy(asc(chatDeliveries.position)),
  );

/** The stored result of each tool call of the Run, in the order of the calls. */
const outputsOf = async (t: Fixture, runId: string) =>
  (await t.fx.events(runId)).flatMap(({ eventType, payload }) =>
    eventType === 'tool.completed' && isRecord(payload)
      ? [payload['output']]
      : [],
  );

const sent = (chatId: string, delivery = 'started') => ({
  status: 'success',
  operation: 'write',
  path: `chat://${chatId}`,
  delivery,
});

describe('write on a Chat locator in the model loop', () => {
  // The harness has no Machine, so a call that needs one fails.
  const t = useChatMessageRunsFixture('chat-write-tool', {
    runsConcurrency: 4,
    allowedTools: ['read', 'write', 'edit'],
  });

  /** The owner sends to a new Chat, whose model plays `steps`. */
  async function runWith(steps: Steps): Promise<Run> {
    const chat = await t.createChat();
    script(t, chat, steps);

    return ownerRun(t, chat.id);
  }

  it('A Run writes to another Chat, and a Chat write needs no Machine', async () => {
    const b = await idleChat(t);

    const source = await runWith([
      call('send', 'write', {
        path: `CHAT://${b.id.toUpperCase()}`,
        content: BODY,
      }),
      answer('I asked Chat B'),
    ]);

    // A stored Chat write holds its delivery, and no content and no marker.
    expect(await outputsOf(t, source.id)).toEqual([sent(b.id)]);
    // The next request of the Run holds the model text of that result.
    expect(JSON.stringify(t.fx.harness.models.prompts)).toContain(
      `"sent chat://${b.id} (started)"`,
    );
    expect(source.status).toBe('completed');
    await t.quiescent();

    const [message, ...others] = await receivedIn(t, b.id);
    expect(others).toEqual([]);
    expect(message).toMatchObject({
      messageKind: 'written',
      messageBody: BODY,
      senderRef: source.chatId,
      sourceRunId: source.id,
    });
    expect(await t.requireRun(message?.runId ?? '')).toMatchObject({
      chatId: b.id,
      origin: 'agent',
      status: 'completed',
    });
    // The write, and the fallback relay that came back.
    expect(await t.chainCount(source.writeChainId)).toBe(2);
  });

  /** A Chat of another owner that takes messages of that owner. */
  async function foreignChat() {
    const other = await createUser(t.fx.harness.db, 'write-tool-other');

    const foreign = await t.fx.harness.tenantDb.runAs(other, async (tx) => {
      const chat = await new ChatsRepository(tx).create({ ownerUserId: other });
      // With an owner-accepted mode, only the owner check can refuse.
      await new RunsRepository(tx).create({
        chatId: chat.id,
        messageId: null,
        userId: other,
        modelId: 'model',
        permissionMode: 'bypass',
        followUpAction: 'continue',
      });

      return chat;
    });

    return { other, foreign };
  }

  it('Bypass does not open another owner', async () => {
    const { other, foreign } = await foreignChat();
    const a = await t.createChat();

    script(t, a, [
      call('send', 'write', { path: `chat://${foreign.id}`, content: BODY }),
      answer('No message went out'),
    ]);

    const source = await ownerRun(t, a.id, 'bypass');

    expect(source).toMatchObject({
      status: 'completed',
      permissionMode: 'bypass',
    });
    expect(await outputsOf(t, source.id)).toEqual([
      {
        status: 'error',
        type: 'not_found',
        message: 'The Chat resource was not found.',
      },
    ]);
    // Read as the owner of the Chat, whom RLS admits.
    expect(
      await t.fx.harness.tenantDb.runAs(other, async (tx) => ({
        items: await tx
          .select()
          .from(chatDeliveries)
          .where(eq(chatDeliveries.chatId, foreign.id)),
        runs: await new RunsRepository(tx).findByChatId(foreign.id, other),
      })),
    ).toMatchObject({ items: [], runs: [{ modelId: 'model' }] });
  });

  it('The Run continues after each refusal', async () => {
    const b = await idleChat(t);
    const archived = await idleChat(t);
    await t.fx.db((tx) =>
      new ChatsRepository(tx).update(archived.id, t.fx.userId, {
        archived: true,
      }),
    );
    const fork = await t.chatsService().forkChat(b.id, t.fx.userId, undefined);
    const { foreign } = await foreignChat();
    const a = await t.createChat();

    const refused: Array<[string, string, UnknownRecord?]> = [
      ['invalid_path', 'chat://'],
      ['invalid_path', `chat://${b.id}/4`],
      ['invalid_path', `chat://${b.id}:raw`],
      ['invalid_input', `chat://${b.id}`, { replace: true }],
      ['invalid_input', `chat://${b.id}`, { content: '' }],
      ['unsupported_operation', `chat://${a.id}`],
      ['not_found', `chat://${randomUUID()}`],
      ['not_found', `chat://${foreign.id}`],
      ['conflict', `chat://${archived.id}`],
      ['unavailable', `chat://${fork.id}`],
    ];

    script(t, a, [
      ...refused.map(([, path, input], index) =>
        call(`write-${index}`, 'write', { path, content: BODY, ...input }),
      ),
      call('edit', 'edit', {
        path: `chat://${b.id}`,
        oldText: 'a',
        newText: 'b',
      }),
      answer('No message went out'),
    ]);

    const source = await ownerRun(t, a.id);
    const outputs = await outputsOf(t, source.id);

    expect(outputs).toMatchObject(
      [...refused.map(([type]) => type), 'unsupported_operation'].map(
        (type) => ({ status: 'error', type }),
      ),
    );
    // A Chat of another owner looks like no Chat.
    expect(outputs[7]).toEqual(outputs[6]);
    expect(source.status).toBe('completed');
    expect(await t.chainCount(source.writeChainId)).toBe(0);
    expect(await t.fx.types(source.id)).not.toContain('native.attempt');

    for (const { id } of [a, b, archived, fork])
      expect(await receivedIn(t, id)).toEqual([]);
  });

  it('Chat B writes to the sender Chat, and the public view of Chat B shows no message', async () => {
    const a = await t.createChat();
    const b = await idleChat(t);
    let asked = '';

    // The model of Chat B writes to the locator that its own request names.
    const reply: Array<ScriptedStepPart> = [];
    script(t, b, [reply, answer('I wrote to the other Chat')], async (step) => {
      if (step > 0) return;

      const request = t.fx.harness.models.prompts
        .map((prompt) => flatten(prompt).join('\n'))
        .find((text) => text.includes(`Sender Chat: chat://${a.id}\n`));

      const path = /Sender Chat: (chat:\/\/[0-9a-f-]{36})/u.exec(
        request ?? '',
      )?.[1];

      reply.push(
        ...call('back', 'write', { path, content: 'Round 3 is done' }),
      );
      // The Run of Chat A ends first, so the message starts a new one.
      await t.fx.terminal(asked);
    });
    script(
      t,
      a,
      [
        call('send', 'write', { path: `chat://${b.id}`, content: BODY }),
        answer('I asked Chat B'),
      ],
      async () => {
        asked = (await t.latestRun(a.id)).id;
      },
    );
    await t.send(a.id);
    await t.quiescent();

    const source = await t.requireRun(asked);
    const [request] = await receivedIn(t, b.id);
    expect(await outputsOf(t, request?.runId ?? '')).toEqual([sent(a.id)]);

    // Chat A gets the written message and no relay beside it.
    expect(await receivedIn(t, a.id)).toMatchObject([
      {
        messageKind: 'written',
        messageBody: 'Round 3 is done',
        senderRef: b.id,
        sourceRunId: request?.runId,
      },
    ]);
    // The item that Chat A got says that no reply goes back without a write.
    expect(JSON.stringify(await itemsOf(a.id))).toContain(
      'If you do not write back, the sender Chat gets no reply to this message.',
    );
    // Both writes. The Run that the second one started owes Chat B nothing.
    expect(await t.chainCount(source.writeChainId)).toBe(2);
    expect(await receivedIn(t, b.id)).toHaveLength(1);

    // A message-started turn is shared.
    await t.fx.db((tx) =>
      new ChatsRepository(tx).update(b.id, t.fx.userId, {
        title: 'Recipient',
        visibility: 'public',
      }),
    );
    const visitor = await createUser(t.fx.harness.db, 'write-tool-visitor');
    const service = t.chatsService();

    // The response of the public route, which projects the stored rows.
    const shared = await new SharedChatsController(service).getSharedChat(
      b.id,
      { limit: 30 },
    );

    const sharedFork = await service.forkSharedChat(b.id, visitor);

    const forked = await t.fx.harness.tenantDb.runAs(visitor, (tx) =>
      new MessagesRepository(tx).findByChatId(sharedFork?.id ?? '', visitor),
    );

    const secrets = new RegExp(`${BODY}|${a.id}|Chat chat-write-tool`, 'u');

    expect(JSON.stringify(await t.fx.messages(b.id))).toMatch(secrets);

    for (const view of [shared, forked]) {
      expect(JSON.stringify(view)).toContain('I wrote to the other Chat');
      expect(JSON.stringify(view)).not.toMatch(secrets);
    }
  });

  it('A worker fails after the write commits', async () => {
    const b = await idleChat(t);
    const seeded = await t.fx.seed();
    t.fx.harness.models.register(seeded.modelId, { kind: 'complete' });
    let release: () => void = () => undefined;

    const held = new Promise<void>((resolve) => {
      release = resolve;
    });

    // Chat B sends nothing back before the assertions.
    script(t, b, [answer('done')], () => held);

    // A worker claims the Run, sends, and is lost: no queue job names it yet.
    const run = await t.requireRun(seeded.runId);
    const context = await t.claim(run);

    const input = { path: `chat://${b.id}`, content: BODY };
    await t.fx.db((tx) =>
      new RunEventsRepository(tx).append(run.id, 'tool.requested', {
        toolCallId: 'send',
        toolName: 'write',
        input,
      }),
    );
    await t.callWrite(context, input.path, { ...input, toolCallId: 'send' });

    try {
      await dispatchRun({
        queue: t.fx.harness.queue,
        ...seeded,
        userId: t.fx.userId,
      });

      expect(await t.fx.terminal(run.id)).toMatchObject({
        status: 'failed',
        error: { code: 'outcome_unknown' },
      });
      expect(
        t.fx.harness.models.streamCalls.filter(
          ({ modelId }) => modelId === seeded.modelId,
        ),
      ).toEqual([]);
      expect(await outputsOf(t, run.id)).toEqual([sent(b.id)]);
      expect(await receivedIn(t, b.id)).toHaveLength(1);
      expect(await t.chainCount(run.writeChainId)).toBe(1);
    } finally {
      release();
    }

    await t.quiescent();
  });

  /** Chat A wrote to an idle Chat B, whose model then plays `steps`. */
  async function messageTo(
    b: Chat,
    steps: Steps,
    during?: (stepIndex: number) => Promise<void>,
  ) {
    script(t, b, steps, during);

    const source = await runWith([
      call('send', 'write', { path: `chat://${b.id}`, content: BODY }),
      answer('I asked Chat B'),
    ]);

    await t.quiescent();
    const [message] = await receivedIn(t, b.id);

    return { source, started: await t.requireRun(message?.runId ?? '') };
  }

  /** The `chat-message` items in the history of a Chat. */
  const itemsOf = async (chatId: string) =>
    (await t.fx.messages(chatId))
      .flatMap(({ parts }) => parts)
      .filter(isContextItemPart)
      .filter(({ data }) => data.producer === 'chat-message');

  it('The sender Chat is deleted after a delivery', async () => {
    const b = await idleChat(t);
    const { source } = await messageTo(b, [answer('done')]);

    await t.chatsService().deleteChat(t.fx.userId, source.chatId);

    expect(await itemsOf(b.id)).toMatchObject([
      { data: { payload: { title: 'Chat chat-write-tool', body: BODY } } },
    ]);

    // The history still names the locator, and a write to it finds no Chat.
    script(t, b, [
      call('back', 'write', { path: `chat://${source.chatId}`, content: BODY }),
      answer('That Chat is gone'),
    ]);
    const next = await ownerRun(t, b.id);

    expect(await outputsOf(t, next.id)).toMatchObject([{ type: 'not_found' }]);
  });

  it('A Continue after a message-started Run failed', async () => {
    const b = await idleChat(t);

    const { started } = await messageTo(
      b,
      [
        [
          ...answer('Reading first'),
          ...call('look', 'read', { path: 'chat://' }),
        ],
      ],
      (step) =>
        step === 0
          ? Promise.resolve()
          : Promise.reject(
              new ProviderFailure('the provider refused the request', {
                code: 'invalid_request',
              }),
            ),
    );

    expect(started).toMatchObject({ origin: 'agent', status: 'failed' });
    const [item, ...others] = await itemsOf(b.id);
    expect(others).toEqual([]);
    const { prompts } = t.fx.harness.models;
    const before = prompts.length;

    const resumed = await t.followUp(started, 'continue');

    const host = (await t.fx.messages(b.id)).find(
      ({ id }) => id === resumed.messageId,
    );

    if (!host) throw new Error('The host message was not found.');

    // The route of the API dispatches the admitted Run.
    await dispatchRun({
      queue: t.fx.harness.queue,
      chatId: b.id,
      runId: resumed.id,
      userId: t.fx.userId,
      modelId: resumed.modelId,
      userMessage: toRunUserMessage(host),
    });

    expect(await t.fx.terminal(resumed.id)).toMatchObject({
      messageId: started.messageId,
      status: 'completed',
    });
    const [request = []] = prompts.slice(before);
    const text = item?.data.text ?? '';
    expect(text).toContain(BODY);
    expect(flatten(request).join('\n').split(text)).toHaveLength(2);
    expect(await itemsOf(b.id)).toEqual([item]);
    await t.quiescent();
  });
});

describe('write on a Chat locator from a Chat with a Workspace pin', () => {
  const MACHINE = 'chat-write-pin-host';

  const t = useChatMessageRunsFixture('chat-write-pin', {
    runsConcurrency: 4,
    allowedTools: ['write', 'enter_workspace'],
    localMachine: MACHINE,
  });

  it.each([
    ['a root', true],
    ['no root', false],
  ])(
    'the pin with %s refuses a file and not a message',
    async (_case, rooted) => {
      const workspacePin: WorkspacePin = 'workspace-write';
      const b = await idleChat(t);
      const a = await t.createChat();
      await mkdir(`${t.fx.directory}/root`, { recursive: true });
      await t.fx.db((tx) =>
        tx
          .update(chats)
          .set({
            workspacePin,
            ...(rooted && {
              workspaceRoot: `machine://${MACHINE}${t.fx.directory}/root`,
              workspaceExecutorId: MACHINE,
              workspaceGeneration: 1,
            }),
          })
          .where(eq(chats.id, a.id)),
      );
      // Only a pin with a verified root admits a file inside that root.
      const inside = `${t.fx.directory}/root/inside.txt`;

      script(t, a, [
        call('inside', 'write', { path: inside, content: 'x' }),
        call('file', 'write', {
          path: `${t.fx.directory}/outside.txt`,
          content: 'x',
        }),
        call('send', 'write', { path: `chat://${b.id}`, content: BODY }),
        answer('done'),
      ]);

      const source = await ownerRun(t, a.id);

      expect(await outputsOf(t, source.id)).toMatchObject([
        rooted ? { created: true } : { type: 'workspace_pin_denied' },
        { type: 'workspace_pin_denied' },
        sent(b.id),
      ]);
      await t.quiescent();
    },
  );
});
