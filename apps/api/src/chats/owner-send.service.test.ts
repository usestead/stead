import { ConflictException } from '@nestjs/common';

import type { Chat, ChatDelivery } from '../db/schema';
import type { Db } from '../db/tenant-db.service';
import {
  ModelConfigurationError,
  ModelNotAvailableError,
} from '../models/models.service';
import type { RunDispatchService } from '../runs/run-dispatch.service';
import { asDouble } from '../testing/support';
import type { ChatLoopService } from './admission/chat-loop.service';
import { ChatsRepository } from './chats-repository';
import { OwnerSendService } from './owner-send.service';

const savepoint = asDouble<Db>({ name: 'savepoint' });

const tx = asDouble<Db>({
  transaction: <T>(work: (scoped: Db) => Promise<T>) => work(savepoint),
});

const text = {
  ownerUserId: 'owner',
  chatId: 'chat-1',
  text: 'Hello',
  permissionMode: 'default',
  surface: 'telegram',
} as const;

type Admitted = Awaited<ReturnType<ChatLoopService['admitUserMessageAndRun']>>;

const started: Admitted = {
  runId: 'run-1',
  modelId: 'model-1',
  userMessage: { id: 'm', seq: 1, parts: [] },
};

function setup(admitted: () => Admitted) {
  const validateTurn = vi.fn<ChatLoopService['validateTurn']>((input) =>
    Promise.resolve({
      selector: undefined,
      effort: undefined,
      permissionMode: input.permissionMode ?? 'default',
      message: { id: input.message.id, parts: [] },
      parts: [{ type: 'text', text: 'validated' }],
    }),
  );

  const admitUserMessageAndRun = vi.fn<
    ChatLoopService['admitUserMessageAndRun']
  >(() => new Promise((resolve) => resolve(admitted())));

  const enqueueInTransaction = vi
    .fn<RunDispatchService['enqueueInTransaction']>()
    .mockResolvedValue(undefined);

  return {
    validateTurn,
    admitUserMessageAndRun,
    enqueueInTransaction,
    service: new OwnerSendService(
      { validateTurn, admitUserMessageAndRun },
      { enqueueInTransaction },
    ),
  };
}

afterEach(() => vi.restoreAllMocks());

describe('OwnerSendService.send', () => {
  it('admits a steer and enqueues its Run in the transaction of the caller', async () => {
    const t = setup(() => started);

    expect(await t.service.send(tx, text)).toBe('sent');
    expect(t.validateTurn.mock.calls[0]?.[0]).toMatchObject({
      userId: 'owner',
      permissionMode: 'default',
      message: { parts: [{ type: 'text', text: 'Hello' }] },
    });
    expect(t.admitUserMessageAndRun).toHaveBeenCalledWith(
      savepoint,
      expect.objectContaining({
        chatId: 'chat-1',
        userId: 'owner',
        parts: [{ type: 'text', text: 'validated' }],
        delivery: 'steer',
        surface: 'telegram',
        takeCreationLock: true,
      }),
    );
    expect(t.enqueueInTransaction).toHaveBeenCalledExactlyOnceWith(savepoint, {
      ...started,
      chatId: 'chat-1',
      userId: 'owner',
    });
  });

  it.each([
    ['steer', 'sent'],
    ['queue', 'waits'],
  ] as const)(
    'enqueues no Run for a pending %s item',
    async (mode, outcome) => {
      const t = setup(() => ({ delivery: asDouble<ChatDelivery>({ mode }) }));

      expect(await t.service.send(tx, text)).toBe(outcome);
      expect(t.enqueueInTransaction).not.toHaveBeenCalled();
    },
  );

  it.each([
    new ConflictException('archived'),
    new ModelNotAvailableError('gone'),
    new ModelConfigurationError('no model'),
  ])('answers a refusal as a value: %s', async (error) => {
    const t = setup(() => {
      throw error;
    });

    expect(await t.service.send(tx, text)).toBe('refused');
  });

  it('passes a failure on', async () => {
    const failure = new Error('connection lost');

    const t = setup(() => {
      throw failure;
    });

    await expect(t.service.send(tx, text)).rejects.toBe(failure);
  });
});

describe('OwnerSendService.isOpen', () => {
  it.each([
    [{ archivedAt: null }, true],
    [{ archivedAt: new Date() }, false],
    [undefined, false],
  ])('%j', async (chat, open) => {
    const find = vi
      .spyOn(ChatsRepository.prototype, 'findById')
      .mockResolvedValue(chat && asDouble<Chat>(chat));

    const t = setup(() => started);

    expect(await t.service.isOpen(tx, 'chat-1', 'owner')).toBe(open);
    expect(find).toHaveBeenCalledWith('chat-1', 'owner');
  });
});
