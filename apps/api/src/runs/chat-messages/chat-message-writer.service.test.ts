import { Logger } from '@nestjs/common';
import { drizzle } from 'drizzle-orm/postgres-js';

import { ChatsRepository } from '../../chats/chats-repository';
import { type Chat, type ChatDelivery, type Run } from '../../db/schema';
import { type PermissionMode } from '../../db/schema/permission-mode';
import { type Db } from '../../db/tenant-db.service';
import { type InstanceConfigReader } from '../../instance-config/instance-config.service';
import { asDouble } from '../../testing/support';
import {
  type ToolContext,
  type ToolErrorResult,
  type ToolResult,
} from '../../tools/types';
import { RunEnqueueCollisionError } from '../errors/run-enqueue-collision-error';
import { NativeFilesRepository } from '../native-files-repository';
import { RunEventsRepository, RunsRepository } from '../runs-repository';
import { WriteChainsRepository } from '../write-chains-repository';
import {
  chatNotFound,
  chatWriteRefusal,
  writeChainLimitReached,
} from './chat-write-refusal';
import { ChatMessageWriter } from './chat-message-writer.service';
import * as runMode from './message-run-mode';
import { type MessageRunService } from './message-run.service';
import * as writtenTurn from './written-turn';

const A = 'aaaaaaaa-0000-4000-8000-000000000001';
const B = 'bbbbbbbb-0000-4000-8000-000000000002';
const input = { path: `chat://${B}`, content: 'Review round 3' };
const deadlock = Object.assign(new Error('deadlock'), { code: '40P01' });

const chatB = asDouble<Chat>({
  id: B,
  ownerUserId: 'owner-1',
  title: 'Recipient',
  archivedAt: null,
});

/** The state in which a write is accepted; each case changes one part of it. */
function setup(
  state: {
    settled?: ToolResult;
    source?: Run | null;
    chat?: Chat | null;
    accepted?: PermissionMode;
    delivery?: 'started' | 'steered' | 'queued' | null;
    count?: number | null;
    limit?: number | null;
    writeBack?: boolean;
    context?: Partial<ToolContext>;
  } = {},
) {
  const tx: Db = drizzle.mock();
  const order: Array<string> = [];
  const commit = vi.fn<() => Promise<void>>().mockResolvedValue();

  const step = <T>(name: string, value: T) => {
    order.push(name);

    return Promise.resolve(value);
  };

  const begin = vi
    .spyOn(NativeFilesRepository.prototype, 'begin')
    .mockImplementation(() => step('admission', state.settled));

  const source =
    state.source === undefined
      ? asDouble<Run>({
          id: 'run-a',
          chatId: A,
          permissionMode: 'bypass',
          writeChainId: 'chain-1',
        })
      : (state.source ?? undefined);

  const findRun = vi
    .spyOn(RunsRepository.prototype, 'findById')
    .mockImplementation(() => step('source', source));

  const lock = vi
    .spyOn(ChatsRepository.prototype, 'lock')
    .mockImplementation(() =>
      step('lock', state.chat === null ? undefined : (state.chat ?? chatB)),
    );

  const isWriteBack = vi
    .spyOn(writtenTurn, 'isWriteBack')
    .mockResolvedValue(state.writeBack ?? false);

  const findSender = vi
    .spyOn(ChatsRepository.prototype, 'findById')
    .mockResolvedValue(asDouble<Chat>({ id: A, title: 'Planner' }));

  const accepted = vi
    .spyOn(runMode, 'latestOwnerMode')
    .mockImplementation(() =>
      step('mode', 'accepted' in state ? state.accepted : 'default'),
    );

  const admit = vi.fn<MessageRunService['admit']>(() =>
    step('admit', {
      item: asDouble<ChatDelivery>({ id: 'item-1' }),
      startedRunId: undefined,
      delivery:
        state.delivery === null ? undefined : (state.delivery ?? 'started'),
    }),
  );

  const charge = vi
    .spyOn(WriteChainsRepository.prototype, 'charge')
    .mockImplementation(() =>
      step('charge', state.count === null ? undefined : (state.count ?? 1)),
    );

  const append = vi
    .spyOn(RunEventsRepository.prototype, 'append')
    .mockImplementation(() => step('result', asDouble({})));

  const log = vi
    .spyOn(Logger.prototype, 'error')
    .mockImplementation(() => undefined);

  const transactions = vi.fn<() => void>();

  const context: ToolContext = {
    userId: 'owner-1',
    chatId: A,
    runId: 'run-a',
    toolCallId: 'call-1',
    attemptId: 'attempt-1',
    nativeDeliverySequence: 7,
    permissionMode: 'default',
    configuredCredentials: [],
    ownerDb: {
      run: async (work) => {
        transactions();
        const value = await work(tx);
        await commit();

        return value;
      },
    },
    ...state.context,
  };

  const writer = new ChatMessageWriter(
    { admit },
    asDouble<InstanceConfigReader>({
      config: {
        runs: {
          maxWritesPerChain: state.limit === undefined ? 100 : state.limit,
          maxLiveSubagents: 8,
        },
      },
    }),
  );

  return {
    tx,
    order,
    commit,
    begin,
    findRun,
    lock,
    isWriteBack,
    source,
    findSender,
    accepted,
    admit,
    charge,
    append,
    log,
    transactions,
    write: (overrides: Partial<Parameters<typeof writer.write>[1]> = {}) =>
      writer.write(context, { ...input, ...overrides }),
  };
}

const archived = asDouble<Chat>({ ...chatB, archivedAt: new Date() });

afterEach(() => vi.restoreAllMocks());

describe('ChatMessageWriter.write', () => {
  it('sends the message in one transaction and records its result', async () => {
    const t = setup();

    const result = await t.write({ path: `chat://${B.toUpperCase()}` });

    expect(result).toEqual({
      status: 'success',
      operation: 'write',
      path: `chat://${B}`,
      delivery: 'started',
    });
    expect(t.transactions).toHaveBeenCalledOnce();
    expect(t.order).toEqual([
      'admission',
      'source',
      'lock',
      'mode',
      'admit',
      'charge',
      'result',
    ]);
    expect(t.begin).toHaveBeenCalledExactlyOnceWith({
      runId: 'run-a',
      userId: 'owner-1',
      fence: { bound: false },
      deliverySequence: 7,
      attemptId: 'attempt-1',
      toolCallId: 'call-1',
      operation: 'write',
      path: `chat://${B}`,
    });
    expect(t.findRun).toHaveBeenCalledExactlyOnceWith('run-a', 'owner-1');
    expect(t.lock).toHaveBeenCalledExactlyOnceWith(B, 'owner-1');
    expect(t.findSender).toHaveBeenCalledExactlyOnceWith(A, 'owner-1');
    expect(t.accepted).toHaveBeenCalledExactlyOnceWith(t.tx, {
      chatId: B,
      ownerUserId: 'owner-1',
    });
    expect(t.admit).toHaveBeenCalledExactlyOnceWith(t.tx, {
      chat: chatB,
      sender: { id: A, title: 'Planner' },
      // The worker runs a stored `bypass` Run as `default`.
      source: {
        id: 'run-a',
        permissionMode: 'default',
        writeChainId: 'chain-1',
      },
      kind: 'written',
      body: 'Review round 3',
      writeBack: false,
    });
    expect(t.isWriteBack).toHaveBeenCalledExactlyOnceWith(t.tx, t.source, B);
    expect(t.charge).toHaveBeenCalledExactlyOnceWith('chain-1', 'owner-1', 100);
    expect(t.append).toHaveBeenCalledExactlyOnceWith('run-a', 'native.result', {
      toolCallId: 'call-1',
      result,
    });
  });

  it('records that the message is a write back', async () => {
    const t = setup({ writeBack: true });
    await t.write();

    expect(t.admit.mock.calls[0]?.[1]).toMatchObject({ writeBack: true });
  });

  it.each(['steered', 'queued'] as const)(
    'reports the delivery %s',
    async (delivery) => {
      await expect(setup({ delivery }).write()).resolves.toMatchObject({
        delivery,
      });
    },
  );

  it.each<[PermissionMode, PermissionMode | undefined, PermissionMode]>([
    ['bypass', 'bypass', 'bypass'],
    ['bypass', 'default', 'default'],
    ['read-only', 'default', 'read-only'],
    ['read-only', undefined, 'read-only'],
    ['bypass', undefined, 'bypass'],
  ])(
    'a %s Run that its worker runs as %s sends as %s',
    async (permissionMode, effective, expected) => {
      const t = setup({
        source: asDouble<Run>({ id: 'run-a', chatId: A, permissionMode }),
        context: { permissionMode: effective },
      });

      await t.write();

      expect(t.admit.mock.calls[0]?.[1].source.permissionMode).toBe(expected);
    },
  );

  it('sends no title for a sender Chat without one', async () => {
    const t = setup();
    t.findSender.mockResolvedValue(undefined);

    await t.write();

    expect(t.admit.mock.calls[0]?.[1].sender).toEqual({ id: A, title: null });
  });

  it('charges without a limit when the operator disables it', async () => {
    const t = setup({ limit: null });

    await expect(t.write()).resolves.toMatchObject({ status: 'success' });
    expect(t.charge).toHaveBeenCalledExactlyOnceWith(
      'chain-1',
      'owner-1',
      null,
    );
  });
});

describe('a refusal without a datastore lookup', () => {
  it.each([
    'chat://',
    `chat://${B}/4`,
    `chat://${B}:M1-5`,
    `chat://${B}:raw`,
    'chat://:D2026-12-24',
    'chat://not-a-uuid',
    `chat://${B}?x=1`,
    '/tmp/file',
  ])('%s is no whole Chat', async (path) => {
    const t = setup();

    await expect(
      t.write({ path, replace: true, content: '' }),
    ).resolves.toMatchObject({ status: 'error', type: 'invalid_path' });
    expect(t.transactions).not.toHaveBeenCalled();
  });

  it.each<
    [string, Partial<typeof input> & { replace?: boolean }, ToolErrorResult]
  >([
    ['a replace', { replace: true }, chatWriteRefusal('replace')],
    ['empty content', { content: '' }, chatWriteRefusal('empty_content')],
  ])('%s', async (_case, overrides, refusal) => {
    const t = setup();

    await expect(t.write(overrides)).resolves.toEqual(refusal);
    expect(t.transactions).not.toHaveBeenCalled();
  });

  it('accepts a write that says it does not replace', async () => {
    await expect(setup().write({ replace: false })).resolves.toMatchObject({
      status: 'success',
    });
  });

  it.each([{ runId: undefined }, { toolCallId: undefined }])(
    'a context without its Run or its call: %o',
    async (context) => {
      const t = setup({ context });

      await expect(t.write()).resolves.toMatchObject({
        type: 'executor_unavailable',
      });
      expect(t.transactions).not.toHaveBeenCalled();
    },
  );
});

describe('a refusal in the transaction', () => {
  // Each case also holds every fault that D9 checks later.
  const later = {
    chat: archived,
    accepted: undefined,
    delivery: null,
    count: null,
  };

  const own = asDouble<Run>({ id: 'run-a', chatId: B });

  it.each<[string, Parameters<typeof setup>[0], ToolErrorResult, string]>([
    [
      'the Run is gone',
      { ...later, source: null },
      chatWriteRefusal('no_run'),
      'source',
    ],
    [
      'the Chat is its own',
      { ...later, source: own },
      chatWriteRefusal('own_chat'),
      'source',
    ],
    ['the Chat is not found', { ...later, chat: null }, chatNotFound(), 'lock'],
    ['the Chat is archived', later, chatWriteRefusal('archived'), 'lock'],
    [
      'the owner never sent there',
      { ...later, chat: chatB },
      chatWriteRefusal('no_owner_message'),
      'mode',
    ],
    [
      'the Chat cannot start a Run',
      { delivery: null, count: null },
      chatWriteRefusal('cannot_start'),
      'admit',
    ],
    [
      'the write chain is at its limit',
      { count: null, limit: 4 },
      writeChainLimitReached(4),
      'charge',
    ],
  ])('%s', async (_case, state, refusal, last) => {
    const t = setup(state);

    await expect(t.write()).resolves.toEqual(refusal);
    // The first fault decides, and the transaction rolls back.
    expect(t.order.at(-1)).toBe(last);
    expect(t.commit).not.toHaveBeenCalled();
    expect(t.append).not.toHaveBeenCalled();
    expect(t.log).not.toHaveBeenCalled();
  });

  it.each<[string, ToolResult]>([
    [
      'the refusal of the admission',
      { status: 'error', type: 'executor_unavailable', message: 'gone' },
    ],
    ['the outcome of an earlier attempt', { status: 'success', delivery: 'x' }],
  ])('returns %s unchanged', async (_case, settled) => {
    const t = setup({ ...later, settled });

    await expect(t.write()).resolves.toBe(settled);
    expect(t.order).toEqual(['admission']);
  });
});

describe('a failure of the transaction', () => {
  it.each([
    ['a deadlock', deadlock],
    ['a queue id collision', new RunEnqueueCollisionError('run', 'run')],
  ])('runs the whole write again after %s', async (_case, failure) => {
    const t = setup();
    t.admit.mockRejectedValueOnce(failure);

    await expect(t.write()).resolves.toMatchObject({ status: 'success' });
    expect(t.transactions).toHaveBeenCalledTimes(2);
    expect(t.begin).toHaveBeenCalledTimes(2);
    expect(t.charge).toHaveBeenCalledOnce();
  });

  it.each([
    ['a queue error', new TypeError('Review round 3 failed'), 'TypeError', 1],
    ['a deadlock that stays', deadlock, '40P01', 5],
  ])(
    'says that nothing was sent after %s, and logs only its kind',
    async (_case, failure, kind, attempts) => {
      const t = setup();
      t.admit.mockRejectedValue(failure);

      await expect(t.write()).resolves.toEqual({
        status: 'error',
        type: 'execution_failed',
        message:
          'The message was not sent, and nothing changed in that Chat. It is safe to try this write again.',
      });
      expect(t.transactions).toHaveBeenCalledTimes(attempts);
      expect(t.log).toHaveBeenCalledExactlyOnceWith(
        `Could not send a Chat-to-Chat message: ${kind}`,
      );
    },
  );

  it('leaves a failed commit unknown', async () => {
    const t = setup();
    const lost = new Error('connection lost');
    t.commit.mockRejectedValue(lost);

    await expect(t.write()).rejects.toBe(lost);
    expect(t.transactions).toHaveBeenCalledOnce();
    expect(t.log).not.toHaveBeenCalled();
  });

  it('knows the outcome when a retry of a failed commit fails before it', async () => {
    const t = setup();
    // A deadlock at the commit rolled back, so the retry decides alone.
    t.commit.mockRejectedValueOnce(deadlock);
    t.transactions.mockReturnValueOnce().mockImplementationOnce(() => {
      throw new Error('no connection');
    });

    await expect(t.write()).resolves.toMatchObject({
      type: 'execution_failed',
    });
  });
});
