import { NotFoundException } from '@nestjs/common';
import { drizzle } from 'drizzle-orm/postgres-js';

import { type Message } from '../../db/schema';
import { type TenantRunner } from '../../db/tenant-db.service';
import { MessagesRepository } from '../chats-repository';
import { ChatMessageBodiesService } from './chat-message-bodies.service';

const USER = 'owner-1';
const TARGET = { userId: USER, chatId: 'chat-1', messageId: 'reply-1' };
const RUN = 'run-1';

function reply(overrides: Partial<Message>): Message {
  return {
    id: 'reply-1',
    chatId: 'chat-1',
    seq: 2,
    absorbedThroughSeq: null,
    role: 'assistant',
    senderUserId: null,
    parts: [],
    attachments: [],
    usage: { runId: RUN, status: 'completed' },
    inReplyTo: 'question-1',
    createdAt: new Date('2026-12-31T00:00:00.000Z'),
    revisedAt: null,
    ...overrides,
  };
}

const CALL = {
  type: 'tool-bash',
  toolCallId: 'call-1',
  state: 'output-available',
  input: { command: 'pnpm test' },
  output: { exitCode: 0 },
  providerMetadata: { openai: { itemId: 'secret' } },
};

const CONTEXT = {
  type: 'data-context',
  data: { producer: 'project', text: 'exact text' },
};

/** The service over one stored message, or over none. */
function serviceOf(message: Message | undefined) {
  const find = vi
    .spyOn(MessagesRepository.prototype, 'findById')
    .mockResolvedValue(message);

  const runAs = vi.fn();

  const tenantDb: TenantRunner = {
    runAs: (userId, run) => {
      runAs(userId);

      return run(drizzle.mock());
    },
  };

  return { service: new ChatMessageBodiesService(tenantDb), find, runAs };
}

const readCall = (
  message: Message | undefined,
  overrides: { toolCallId?: string; runId?: string } = {},
) =>
  serviceOf(message).service.toolCall({
    ...TARGET,
    toolCallId: 'call-1',
    runId: RUN,
    ...overrides,
  });

describe('ChatMessageBodiesService', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('reads the message in the scope of the caller', async () => {
    const { service, find, runAs } = serviceOf(reply({ parts: [CALL] }));

    await service.toolCall({ ...TARGET, toolCallId: 'call-1', runId: RUN });

    expect(runAs).toHaveBeenCalledWith(USER);
    expect(find).toHaveBeenCalledWith('chat-1', USER, 'reply-1');
  });

  it('returns only the body of the named call', async () => {
    const other = { ...CALL, toolCallId: 'call-0', output: 'another result' };

    // Neither a part of another type nor another call answers for this one.
    const message = reply({
      parts: [
        'malformed',
        { toolCallId: 'call-1', output: 'no type' },
        { type: 'data-tool-', toolCallId: 'call-1', output: 'not a tool' },
        other,
        CALL,
      ],
    });

    const body = await readCall(message);

    expect(body).toStrictEqual({ input: CALL.input, output: CALL.output });
  });

  it('returns the error text of a failed call', async () => {
    const failed = {
      type: 'tool-bash',
      toolCallId: 'call-1',
      input: {},
      errorText: 'exit 1',
    };

    await expect(readCall(reply({ parts: [failed] }))).resolves.toEqual({
      input: {},
      errorText: 'exit 1',
    });
  });

  it.each([
    ['no message', undefined, {}],
    ['another call', reply({ parts: [CALL] }), { toolCallId: 'call-2' }],
    ['another Run', reply({ parts: [CALL] }), { runId: 'run-2' }],
    ['no named Run', reply({ parts: [CALL] }), { runId: undefined }],
    ['a reply without a Run', reply({ parts: [CALL], usage: null }), {}],
  ])('has one answer for %s', async (_case, message, overrides) => {
    await expect(readCall(message, overrides)).rejects.toEqual(
      new NotFoundException('Message content not found'),
    );
  });

  it('reads an old reply that names no Run without one', async () => {
    const message = reply({ parts: [CALL], usage: { status: 'completed' } });

    await expect(readCall(message, { runId: undefined })).resolves.toEqual({
      input: CALL.input,
      output: CALL.output,
    });
  });

  it('returns only the context items, in stored order and with their text', async () => {
    const second = { ...CONTEXT, data: { producer: 'git', text: 'state' } };

    const { service } = serviceOf(
      reply({ parts: [CONTEXT, { type: 'text', text: 'Hi' }, CALL, second] }),
    );

    await expect(service.contextItems(TARGET)).resolves.toEqual([
      CONTEXT,
      second,
    ]);
  });

  it('has the same answer for the context items of no message', async () => {
    await expect(
      serviceOf(undefined).service.contextItems(TARGET),
    ).rejects.toEqual(new NotFoundException('Message content not found'));
  });
});
