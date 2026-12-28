import { Logger } from '@nestjs/common';
import { drizzle } from 'drizzle-orm/postgres-js';

import { ChatDeliveriesRepository } from '../../chats/chat-deliveries.repository';
import { ChatMessageDeliveriesRepository } from '../../chats/chat-message-deliveries.repository';
import { ChatsRepository } from '../../chats/chats-repository';
import { type Chat, type ChatDelivery, type Run } from '../../db/schema';
import { type PermissionMode } from '../../db/schema/permission-mode';
import { type InstanceConfigReader } from '../../instance-config/instance-config.service';
import { type ResolvedSendSettings } from '../../models/models.service';
import { chatDeliveryRow } from '../../testing/chat-delivery-rows';
import { type Db } from '../../db/tenant-db.service';
import { asDouble } from '../../testing/support';
import { RunEnqueueCollisionError } from '../errors/run-enqueue-collision-error';
import { type JobNoticeRunService } from '../job-notice-run.service';
import * as liveRunSignal from '../live-run-signal';
import { RunsRepository } from '../runs-repository';
import * as runMode from './message-run-mode';
import { MessageRunService } from './message-run.service';

const NOW = new Date('2026-12-25T12:00:00.000Z');
const OWNER = { chatId: 'chat-b', ownerUserId: 'owner-1' };

const chat = asDouble<Chat>({
  id: 'chat-b',
  ownerUserId: 'owner-1',
  title: 'Recipient',
  archivedAt: null,
  modelSelection: { selector: 'model-b', effort: 'high', revision: 3 },
});

const source = {
  id: 'source-run',
  permissionMode: 'bypass' as const,
  writeChainId: 'chain-1',
};

const pendingMessage = (overrides: Partial<ChatDelivery> = {}) =>
  chatDeliveryRow({
    ...OWNER,
    id: 'new-item',
    producer: 'chat',
    mode: 'chat',
    senderRef: 'chat-a',
    settings: { permissionMode: 'bypass' },
    writeChainId: 'chain-1',
    ...overrides,
  });

const resolved = asDouble<ResolvedSendSettings>({ modelId: 'model-b' });

function setup(
  input: {
    oldest?: ChatDelivery | null;
    live?: boolean;
    accepted?: PermissionMode;
    enabled?: ReadonlyArray<PermissionMode>;
    settings?: ResolvedSendSettings | null;
    /** Whether the live Run takes the new message; absent without a live Run. */
    taken?: boolean;
  } = {},
) {
  const oldest = input.oldest === undefined ? pendingMessage() : input.oldest;

  const insert = vi
    .spyOn(ChatMessageDeliveriesRepository.prototype, 'insertPending')
    .mockResolvedValue(pendingMessage());

  const lockOldest = vi
    .spyOn(ChatMessageDeliveriesRepository.prototype, 'lockFirstPending')
    .mockResolvedValue(oldest ?? undefined);

  const findLive = vi
    .spyOn(RunsRepository.prototype, 'findActiveByChatId')
    .mockResolvedValue(
      input.live === true ? asDouble<Run>({ id: 'live-run' }) : undefined,
    );

  const accepted = vi
    .spyOn(runMode, 'latestOwnerMode')
    .mockResolvedValue('accepted' in input ? input.accepted : 'default');

  vi.spyOn(ChatsRepository.prototype, 'transactionNow').mockResolvedValue(NOW);

  const deliverNotices = vi
    .spyOn(ChatDeliveriesRepository.prototype, 'deliverPendingJobNotices')
    .mockResolvedValue();

  vi.spyOn(
    ChatDeliveriesRepository.prototype,
    'markDelivered',
  ).mockImplementation((id, ownerUserId, { messageId, runId }) =>
    Promise.resolve(
      pendingMessage({
        id,
        ownerUserId,
        state: 'delivered',
        deliveredMessageId: messageId ?? null,
        runId,
      }),
    ),
  );

  const run = asDouble<
    Awaited<ReturnType<JobNoticeRunService['createHostRun']>>
  >({
    runId: 'started-run',
    userMessage: { id: 'host-message', seq: 4, parts: [] },
  });

  const hostRuns = {
    createHostRun: vi
      .fn<JobNoticeRunService['createHostRun']>()
      .mockResolvedValue(run),
    resolveStoredRunSettings: vi
      .fn<JobNoticeRunService['resolveStoredRunSettings']>()
      .mockReturnValue(
        input.settings === null ? undefined : (input.settings ?? resolved),
      ),
    dispatchHostRun: vi
      .fn<JobNoticeRunService['dispatchHostRun']>()
      .mockResolvedValue(),
  };

  const tx = drizzle.mock();

  const signal = vi
    .spyOn(liveRunSignal, 'signalEligibleMessage')
    .mockResolvedValue(input.taken);

  const runWait = { wakeForChatInTransaction: vi.fn() };

  const service = new MessageRunService(
    hostRuns,
    asDouble<InstanceConfigReader>({
      config: {
        tools: { permissionModes: input.enabled ?? ['default', 'bypass'] },
      },
    }),
    runWait,
  );

  return {
    tx,
    run,
    signal,
    runWait,
    service,
    hostRuns,
    insert,
    lockOldest,
    findLive,
    accepted,
    deliverNotices,
    admit: () =>
      service.admit(tx, {
        chat,
        sender: { id: 'chat-a', title: 'Planner' },
        source,
        kind: 'written',
        writeBack: false,
        body: 'Review round 3',
      }),
  };
}

afterEach(() => vi.restoreAllMocks());

describe('MessageRunService.admit', () => {
  it('stores the message with its sender and its source Run', async () => {
    const { admit, insert } = setup();

    await admit();

    expect(insert).toHaveBeenCalledExactlyOnceWith({
      ...OWNER,
      senderChatId: 'chat-a',
      kind: 'written',
      writeBack: false,
      title: 'Planner',
      body: 'Review round 3',
      sourceRun: source,
    });
  });

  it('starts the Run of the new message on an idle Chat', async () => {
    const {
      admit,
      tx,
      run,
      signal,
      hostRuns,
      deliverNotices,
      lockOldest,
      findLive,
    } = setup();

    const result = await admit();

    expect(result).toMatchObject({
      item: {
        id: 'new-item',
        ownerUserId: 'owner-1',
        state: 'delivered',
        deliveredMessageId: 'host-message',
        runId: 'started-run',
      },
      startedRunId: 'started-run',
      delivery: 'started',
    });
    expect(lockOldest).toHaveBeenCalledWith('chat-b', 'owner-1');
    expect(findLive).toHaveBeenCalledWith('chat-b', 'owner-1');
    // The bypass of the source Run falls to the accepted `default`.
    expect(hostRuns.resolveStoredRunSettings).toHaveBeenCalledExactlyOnceWith(
      'default',
      chat.modelSelection,
      NOW,
    );
    expect(hostRuns.createHostRun).toHaveBeenCalledExactlyOnceWith(
      tx,
      OWNER,
      resolved,
      { origin: 'agent', writeChainId: 'chain-1' },
    );
    expect(deliverNotices).toHaveBeenCalledExactlyOnceWith(
      'chat-b',
      'owner-1',
      { messageId: 'host-message', runId: 'started-run' },
    );
    expect(hostRuns.dispatchHostRun).toHaveBeenCalledExactlyOnceWith(tx, run);
    // The message is in the new Run, so nothing waits for a signal.
    expect(signal).not.toHaveBeenCalled();
  });

  it.each([
    [true, 'steered'],
    [false, 'queued'],
  ])(
    'starts the Run of an older message (that Run takes the new one: %s)',
    async (taken, delivery) => {
      const { admit, hostRuns, accepted, signal } = setup({
        taken,
        oldest: pendingMessage({
          id: 'older-item',
          settings: { permissionMode: 'read-only' },
          writeChainId: 'older-chain',
        }),
        enabled: ['read-only', 'default'],
      });

      await expect(admit()).resolves.toMatchObject({
        item: { id: 'new-item', state: 'pending' },
        startedRunId: 'started-run',
        delivery,
      });
      // The Run that is live after the start decides the state of the message.
      expect(signal.mock.invocationCallOrder[0]).toBeGreaterThan(
        hostRuns.createHostRun.mock.invocationCallOrder[0],
      );
      expect(accepted).toHaveBeenCalledWith(expect.anything(), OWNER);
      expect(hostRuns.resolveStoredRunSettings).toHaveBeenCalledWith(
        'read-only',
        chat.modelSelection,
        NOW,
      );
      expect(hostRuns.createHostRun).toHaveBeenCalledWith(
        expect.anything(),
        OWNER,
        resolved,
        { origin: 'agent', writeChainId: 'older-chain' },
      );
    },
  );

  it.each<
    [string, Parameters<typeof setup>[0], 'steered' | 'queued' | undefined]
  >([
    ['a live Run takes it', { live: true, taken: true }, 'steered'],
    ['a live Run cannot take it', { live: true, taken: false }, 'queued'],
    ['the Chat has no owner-accepted mode', { accepted: undefined }, undefined],
    ['the operator enables no mode for it', { enabled: ['bypass'] }, undefined],
    ['the settings of the Chat are not valid', { settings: null }, undefined],
    [
      'an older message cannot start',
      { settings: null, oldest: pendingMessage({ id: 'older-item' }) },
      'queued',
    ],
  ])('the message stays pending when %s', async (_case, input, delivery) => {
    const { admit, hostRuns, signal, tx, runWait } = setup(input);

    await expect(admit()).resolves.toEqual({
      item: pendingMessage(),
      startedRunId: undefined,
      delivery,
    });
    expect(signal).toHaveBeenCalledExactlyOnceWith(
      tx,
      { chatId: 'chat-b', userId: 'owner-1' },
      runWait,
      'new-item',
    );
    expect(hostRuns.createHostRun).not.toHaveBeenCalled();
    expect(hostRuns.dispatchHostRun).not.toHaveBeenCalled();
  });
});

describe('MessageRunService.startOldest', () => {
  it('reads no message of an archived Chat', async () => {
    const { service, tx, lockOldest, hostRuns } = setup();

    await expect(
      service.startOldest(tx, { ...chat, archivedAt: NOW }),
    ).resolves.toBeUndefined();
    expect(lockOldest).not.toHaveBeenCalled();
    expect(hostRuns.createHostRun).not.toHaveBeenCalled();
  });

  it.each([
    ['no message is pending', null],
    ['an item has no mode', pendingMessage({ settings: null })],
    ['an item has no write chain', pendingMessage({ writeChainId: null })],
  ])('starts nothing when %s', async (_case, oldest) => {
    const { service, tx, hostRuns } = setup({ oldest });

    await expect(service.startOldest(tx, chat)).resolves.toBeUndefined();
    expect(hostRuns.createHostRun).not.toHaveBeenCalled();
  });
});

describe('MessageRunService.startAfterCompletion', () => {
  /** A settlement transaction whose savepoint hands out `savepoint`. */
  function settlement(locked: Chat | undefined = chat) {
    const savepoint: Db = drizzle.mock();
    const base = setup();

    const lock = vi
      .spyOn(ChatsRepository.prototype, 'lock')
      .mockResolvedValue(locked);

    const tx = asDouble<Db>({
      transaction: <T>(work: (inner: Db) => Promise<T>) => work(savepoint),
    });

    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);

    return {
      ...base,
      savepoint,
      lock,
      error,
      start: () => base.service.startAfterCompletion(tx, OWNER),
    };
  }

  it('locks the Chat and starts the Run inside the savepoint', async () => {
    const { start, lock, savepoint, hostRuns, run } = settlement();

    await start();

    expect(lock).toHaveBeenCalledExactlyOnceWith('chat-b', 'owner-1');
    expect(hostRuns.dispatchHostRun).toHaveBeenCalledExactlyOnceWith(
      savepoint,
      run,
    );
  });

  it('starts nothing when the Chat is gone', async () => {
    const { start, lock, lockOldest, error } = settlement();
    lock.mockResolvedValue(undefined);

    await start();

    expect(lockOldest).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  it.each([
    [
      'a queue error',
      new TypeError('Review round 3 could not be queued'),
      'TypeError',
    ],
    [
      'a datastore error',
      Object.assign(new Error('Review round 3'), { code: '23505' }),
      '23505',
    ],
    ['a failure that is no error', 'Review round 3', 'unknown'],
  ])(
    'keeps the completed Run after %s, and logs only its kind',
    async (_case, failure, kind) => {
      const { start, hostRuns, error } = settlement();
      hostRuns.dispatchHostRun.mockRejectedValue(failure);

      await expect(start()).resolves.toBeUndefined();

      expect(error).toHaveBeenCalledExactlyOnceWith(
        `Could not start a Run for a pending Chat-to-Chat message: ${kind}`,
      );
    },
  );

  it.each([
    ['a deadlock', Object.assign(new Error('deadlock'), { code: '40P01' })],
    [
      'a serialization failure',
      Object.assign(new Error('serialization'), { code: '40001' }),
    ],
    ['a queue id collision', new RunEnqueueCollisionError('run', 'run')],
  ])('hands %s to the retry of the settlement', async (_case, failure) => {
    const { start, hostRuns, error } = settlement();
    hostRuns.dispatchHostRun.mockRejectedValue(failure);

    await expect(start()).rejects.toBe(failure);
    expect(error).not.toHaveBeenCalled();
  });
});
