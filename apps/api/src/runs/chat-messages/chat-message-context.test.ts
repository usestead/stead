import { drizzle } from 'drizzle-orm/postgres-js';

import { createChatMessageItem } from '../../chats/chat-message-item';
import { ChatMessageDeliveriesRepository } from '../../chats/chat-message-deliveries.repository';
import { type ChatDelivery } from '../../db/schema';
import { chatDeliveryRow } from '../../testing/chat-delivery-rows';
import { ArtifactsRepository } from '../../tools/artifacts';
import {
  compileToolPermissionMap,
  type ToolPermissionMap,
} from '../../tools/permissions';
import {
  createChatMessageContext,
  storeMessageArtifacts,
} from './chat-message-context';

const RUN_ID = '11111111-1111-4111-8111-111111111111';
const CHAT_A = '22222222-2222-4222-8222-222222222222';
const CHAT_B = '33333333-3333-4333-8333-333333333333';
const SOURCE_RUN_ID = '44444444-4444-4444-8444-444444444444';
const MESSAGE_ID = '55555555-5555-4555-8555-555555555555';
const DELIVERY_ID = '66666666-6666-4666-8666-666666666666';
const ANSWERED_ID = '88888888-8888-4888-8888-888888888888';
const LONG_BODY = `${'x'.repeat(16_000)}TAIL`;

const run = {
  runId: RUN_ID,
  chatId: CHAT_B,
  userId: 'owner-1',
  userMessage: { id: MESSAGE_ID, seq: 1 },
};

const delivery = (overrides: Partial<ChatDelivery> = {}) =>
  chatDeliveryRow({
    id: DELIVERY_ID,
    chatId: CHAT_B,
    ownerUserId: 'owner-1',
    producer: 'chat',
    senderRef: CHAT_A,
    mode: 'chat',
    parts: [],
    state: 'delivered',
    messageKind: 'written',
    messageTitle: 'Planner',
    messageBody: 'Review round 3',
    sourceRunId: SOURCE_RUN_ID,
    writeBack: false,
    ...overrides,
  });

const relay = {
  messageKind: 'relay' as const,
  answersDeliveryId: ANSWERED_ID,
  replySeq: 7,
};

const failure = {
  messageKind: 'failure' as const,
  messageBody: null,
  answersDeliveryId: ANSWERED_ID,
  endedRunStatus: 'expired' as const,
};

function setup(
  input: {
    deliveries?: Array<ChatDelivery>;
    triggerParts?: ReadonlyArray<unknown>;
    offered?: ReadonlyArray<string>;
    policy?: ToolPermissionMap;
    mode?: 'default' | 'bypass';
    maxBytes?: number;
    seq?: number | null;
    subagent?: boolean;
    messageSeq?: number;
  } = {},
) {
  const listDelivered = vi
    .spyOn(ChatMessageDeliveriesRepository.prototype, 'listDeliveredFor')
    .mockResolvedValue(
      (input.deliveries ?? [delivery()]).map((item, index) => ({
        item,
        started: index === 0,
      })),
    );

  const nextSeq = vi
    .spyOn(ArtifactsRepository.prototype, 'nextSeq')
    .mockResolvedValue(input.seq === null ? undefined : (input.seq ?? 3));

  const context = createChatMessageContext({
    tx: drizzle.mock(),
    run: {
      ...run,
      userMessage: { ...run.userMessage, seq: input.messageSeq ?? 1 },
    },
    subagent: input.subagent ?? false,
    triggerParts: input.triggerParts ?? [],
    offeredToolIds: input.offered ?? ['read', 'write'],
    permissions: {
      permissionPolicy: compileToolPermissionMap(
        input.policy ?? { read: { allow: true } },
        'test-policy',
      ),
      permissionMode: input.mode ?? 'default',
    },
    maxBytes: input.maxBytes ?? 1_000_000,
  });

  return { context, listDelivered, nextSeq };
}

afterEach(() => vi.restoreAllMocks());

describe('createChatMessageContext', () => {
  it.each([
    ['the first message of a subagent', { subagent: true }, true],
    ['a later message to a subagent', { subagent: true, messageSeq: 3 }, false],
    ['the first message of another Chat', { subagent: false }, false],
  ])('says that the Chat is a subagent: %s', async (_name, input, said) => {
    const { items } = await setup(input).context;

    expect(items).toHaveLength(1);
    expect(items[0]?.data.text.includes('This Chat is a subagent.')).toBe(said);
  });

  it('authors one item for each message delivered to the received message', async () => {
    const second = '77777777-7777-4777-8777-777777777777';

    const { context, listDelivered, nextSeq } = setup({
      deliveries: [
        delivery(),
        delivery({ id: second, messageTitle: null, messageBody: 'Round 4' }),
      ],
    });

    const { items, artifacts } = await context;

    expect(listDelivered).toHaveBeenCalledExactlyOnceWith(
      CHAT_B,
      'owner-1',
      MESSAGE_ID,
    );
    expect(items.map((item) => item.data)).toMatchObject([
      {
        runId: RUN_ID,
        payload: {
          kind: 'written',
          relation: 'started',
          senderChatId: CHAT_A,
          sourceRunId: SOURCE_RUN_ID,
          title: 'Planner',
          body: 'Review round 3',
        },
      },
      { payload: { relation: 'joined', title: null, body: 'Round 4' } },
    ]);
    expect(artifacts).toEqual([]);
    expect(nextSeq).not.toHaveBeenCalled();
  });

  it('authors a fallback relay and a failure notice', async () => {
    const { items, artifacts } = await setup({
      deliveries: [delivery(relay), delivery(failure)],
    }).context;

    const sender = { senderChatId: CHAT_A, sourceRunId: SOURCE_RUN_ID };

    expect(items.map(({ data }) => data.payload)).toEqual([
      {
        ...sender,
        kind: 'relay',
        relation: 'started',
        title: 'Planner',
        body: 'Review round 3',
        replyLocator: `chat://${CHAT_A}/7`,
      },
      {
        ...sender,
        kind: 'failure',
        relation: 'joined',
        title: 'Planner',
        endedRunStatus: 'expired',
      },
    ]);
    expect(artifacts).toEqual([]);
  });

  it('reserves no artifact number for a long fallback relay', async () => {
    const { context, nextSeq } = setup({
      deliveries: [delivery({ ...relay, messageBody: LONG_BODY })],
    });

    const { items, artifacts } = await context;

    expect(nextSeq).not.toHaveBeenCalled();
    expect(artifacts).toEqual([]);
    expect(items[0]?.data.text).toContain(
      `The full reply is at chat://${CHAT_A}/7.`,
    );
  });

  it('authors nothing on a message that already holds the item', async () => {
    const stored = createChatMessageItem({
      runId: RUN_ID,
      message: {
        kind: 'written',
        writeBack: false,
        senderChatId: CHAT_A,
        sourceRunId: SOURCE_RUN_ID,
        title: null,
        body: 'Review round 3',
      },
      started: true,
      artifactLocator: undefined,
      writeOffered: true,
      subagent: false,
    });

    const { context, listDelivered } = setup({
      triggerParts: [{ type: 'text', text: 'x' }, stored],
    });

    expect(await context).toEqual({ items: [], artifacts: [] });
    expect(listDelivered).not.toHaveBeenCalled();
  });

  it('authors the item beside an item of another producer', async () => {
    const other = {
      type: 'data-context',
      data: { v: 1, producer: 'job', runId: RUN_ID, payload: {}, text: 'x' },
    };

    const { context } = setup({ triggerParts: [other] });

    expect((await context).items).toHaveLength(1);
  });

  it.each([
    { offered: ['read', 'write'], named: true },
    { offered: ['read'], named: false },
  ])(
    'names the way to write back only when `write` is offered: $offered',
    async ({ offered, named }) => {
      const [item] = (await setup({ offered }).context).items;

      expect(item?.data.text.includes('To write back')).toBe(named);
    },
  );

  it('stages a long body under the reserved number and names its locator', async () => {
    const { context, nextSeq } = setup({
      deliveries: [delivery({ messageBody: LONG_BODY })],
      // The number decides: the clause names the allocated locator.
      policy: {
        read: { allow: [{ field: 'path', literal: 'artifact://write-3' }] },
      },
    });

    const { items, artifacts } = await context;

    expect(nextSeq).toHaveBeenCalledExactlyOnceWith(CHAT_B, 'owner-1');
    expect(artifacts).toEqual([
      {
        seq: 3,
        deliveryId: DELIVERY_ID,
        body: LONG_BODY,
        maxBytes: 1_000_000,
      },
    ]);
    expect(items[0]?.data.payload['artifactLocator']).toBe(
      'artifact://write-3',
    );
  });

  it('stages a body whose size is exactly the byte limit', async () => {
    const { context } = setup({
      deliveries: [delivery({ messageBody: LONG_BODY })],
      maxBytes: LONG_BODY.length,
    });

    expect((await context).artifacts).toHaveLength(1);
  });

  it('stages a long body in `bypass` without a `read` group', async () => {
    const { context } = setup({
      deliveries: [delivery({ messageBody: LONG_BODY })],
      policy: {},
      mode: 'bypass',
    });

    expect((await context).artifacts).toHaveLength(1);
  });

  it.each([
    ['The Run has no read tool', { offered: ['write'] }],
    [
      'the `read` group refuses the allocated locator',
      {
        policy: {
          read: {
            allow: true as const,
            reject: [{ field: 'path', literal: 'artifact://write-3' }],
          },
        },
      },
    ],
    ['the body is over the byte limit', { maxBytes: LONG_BODY.length - 1 }],
    ['the Chat gives no number', { seq: null }],
  ])('keeps only the inline part: %s', async (_case, options) => {
    const { items, artifacts } = await setup({
      deliveries: [delivery({ messageBody: LONG_BODY })],
      ...options,
    }).context;

    expect(artifacts).toEqual([]);
    expect(items[0]?.data.text).toContain('4 characters are left out.');
    expect(items[0]?.data.text).not.toContain('artifact://');
  });

  it.each([
    { messageKind: null },
    { senderRef: null },
    { sourceRunId: null },
    { messageBody: null },
    { ...relay, messageBody: null },
    { ...relay, replySeq: null },
    { ...failure, endedRunStatus: null },
  ])('rejects a row the datastore cannot hold: %o', async (missing) => {
    await expect(
      setup({ deliveries: [delivery(missing)] }).context,
    ).rejects.toThrow(`Delivery ${DELIVERY_ID} is not a Chat-to-Chat message.`);
  });
});

describe('storeMessageArtifacts', () => {
  it('stores each full body as a `write` artifact of the receiving Run', async () => {
    const insertArtifact = vi
      .spyOn(ArtifactsRepository.prototype, 'insertArtifact')
      .mockResolvedValue({ id: 'artifact-id', createdAt: new Date() });

    const insertParts = vi
      .spyOn(ArtifactsRepository.prototype, 'insertParts')
      .mockResolvedValue(undefined);

    await storeMessageArtifacts(drizzle.mock(), run, [
      { seq: 3, deliveryId: DELIVERY_ID, body: LONG_BODY, maxBytes: 20_000 },
    ]);

    expect(insertArtifact).toHaveBeenCalledExactlyOnceWith({
      chatId: CHAT_B,
      seq: 3,
      toolName: 'write',
      toolCallId: DELIVERY_ID,
      runId: RUN_ID,
      complete: true,
    });
    expect(insertParts).toHaveBeenCalledExactlyOnceWith('artifact-id', [
      expect.objectContaining({
        name: '',
        contentType: 'text/plain',
        content: Buffer.from(LONG_BODY),
      }),
    ]);
  });
});
