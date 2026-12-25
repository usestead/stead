import { ChatMessageDeliveriesRepository } from '../chats/chat-message-deliveries.repository';
import { type Run } from '../db/schema';
import { type Db } from '../db/tenant-db.service';
import { asDouble } from '../testing/support';
import {
  notifyLiveRunSteering,
  signalEligibleMessage,
} from './live-run-signal';
import { type RunWaitService } from './run-wait.service';
import { RunsRepository } from './runs-repository';

const now = new Date('2026-10-27T00:00:00.000Z');

const liveRun: Run = {
  id: 'run-live',
  kind: 'turn',
  origin: 'owner',
  chatId: 'chat-id',
  messageId: 'message-id',
  userId: 'user-id',
  modelId: 'system:openai:gpt-5.4-mini',
  selector: 'system:openai:gpt-5.4-mini',
  status: 'running_model',
  workerId: 'worker-1',
  activeAttemptId: 'attempt-1',
  completedAttemptId: null,
  turnToolAvailability: null,
  cancelRequestedAt: null,
  error: null,
  createdAt: now,
  startedAt: now,
  finishedAt: null,
  effort: null,
  selectedEffort: null,
  selectionRevision: null,
  permissionMode: 'default',
  followUpAction: null,
  sourceRunId: null,
  writeChainId: '0c9f4c2e-5a3d-4f0b-9d59-3b1d6f1f7a10',
  wakeGeneration: 0,
  currentJobId: null,
  awaiting: null,
};

describe('notifyLiveRunSteering', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const runWait: Pick<RunWaitService, 'wakeForChatInTransaction'> = {
    wakeForChatInTransaction: vi.fn(() => Promise.resolve(false)),
  };

  it('sends the interrupt pointer for the live Run of the Chat', async () => {
    const execute = vi.fn(() => Promise.resolve([]));
    const tx = asDouble<Db>({ execute });

    const find = vi
      .spyOn(RunsRepository.prototype, 'findActiveByChatId')
      .mockResolvedValue(liveRun);

    await notifyLiveRunSteering(
      tx,
      { chatId: 'chat-id', userId: 'user-id' },
      'interrupt',
      runWait,
    );

    expect(find).toHaveBeenCalledWith('chat-id', 'user-id');
    expect(execute).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(execute.mock.calls)).toContain(
      JSON.stringify(JSON.stringify({ runId: liveRun.id, kind: 'interrupt' })),
    );
  });

  it('sends the steer pointer for a steer item', async () => {
    const execute = vi.fn(() => Promise.resolve([]));

    vi.spyOn(RunsRepository.prototype, 'findActiveByChatId').mockResolvedValue(
      liveRun,
    );
    await notifyLiveRunSteering(
      asDouble<Db>({ execute }),
      { chatId: 'chat-id', userId: 'user-id' },
      'steer',
      runWait,
    );

    expect(JSON.stringify(execute.mock.calls)).toContain(
      JSON.stringify(JSON.stringify({ runId: liveRun.id, kind: 'steer' })),
    );
  });

  it.each(['steer', 'interrupt'] as const)(
    'wakes a Run awaiting jobs for a %s item instead of notifying its worker',
    async (kind) => {
      const execute = vi.fn(() => Promise.resolve([]));
      const tx = asDouble<Db>({ execute });

      const awaitingRun = {
        ...liveRun,
        status: 'awaiting_jobs' as const,
        workerId: null,
        activeAttemptId: null,
        awaiting: {
          kind: 'jobs' as const,
          toolCallId: 'tool-call-id',
          toolInput: { jobs: ['job-id'] },
          jobIds: ['job-id'],
          deadline: '2026-10-27T01:00:00.000Z',
        },
      };

      const wakeForChatInTransaction = vi.fn(() => Promise.resolve(true));

      vi.spyOn(
        RunsRepository.prototype,
        'findActiveByChatId',
      ).mockResolvedValue(awaitingRun);

      await notifyLiveRunSteering(
        tx,
        { chatId: 'chat-id', userId: 'user-id' },
        kind,
        { wakeForChatInTransaction },
      );

      expect(wakeForChatInTransaction).toHaveBeenCalledWith(tx, {
        chatId: 'chat-id',
        userId: 'user-id',
        kind,
      });
      expect(execute).not.toHaveBeenCalled();
    },
  );
  it('notifies a queued Run that still carries awaiting jobs data', async () => {
    const execute = vi.fn(() => Promise.resolve([]));
    const tx = asDouble<Db>({ execute });
    const wakeForChatInTransaction = vi.fn(() => Promise.resolve(true));

    const queuedRun = {
      ...liveRun,
      status: 'queued' as const,
      activeAttemptId: null,
      workerId: null,
      awaiting: {
        kind: 'jobs' as const,
        toolCallId: 'tool-call-id',
        toolInput: { jobs: ['job-id'] },
        jobIds: ['job-id'],
        deadline: '2026-10-27T01:00:00.000Z',
      },
    };

    vi.spyOn(RunsRepository.prototype, 'findActiveByChatId').mockResolvedValue(
      queuedRun,
    );

    await notifyLiveRunSteering(
      tx,
      { chatId: 'chat-id', userId: 'user-id' },
      'steer',
      { wakeForChatInTransaction },
    );

    expect(execute).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(execute.mock.calls)).toContain(
      JSON.stringify(JSON.stringify({ runId: queuedRun.id, kind: 'steer' })),
    );
    expect(wakeForChatInTransaction).not.toHaveBeenCalled();
  });

  it('leaves steering pending for a Run awaiting quota', async () => {
    const execute = vi.fn(() => Promise.resolve([]));
    const wakeForChatInTransaction = vi.fn(() => Promise.resolve(true));
    const tx = asDouble<Db>({ execute });

    vi.spyOn(RunsRepository.prototype, 'findActiveByChatId').mockResolvedValue({
      ...liveRun,
      status: 'awaiting_quota',
      activeAttemptId: null,
      awaiting: {
        kind: 'quota',
        failureClass: 'rate_limited',
        resetsAt: '2026-10-27T02:00:00.000Z',
        wakeAt: '2026-10-27T02:01:00.000Z',
        resumeAt: 'request',
        waitCount: 1,
      },
    });

    await notifyLiveRunSteering(
      tx,
      { chatId: 'chat-id', userId: 'user-id' },
      'steer',
      { wakeForChatInTransaction },
    );

    expect(wakeForChatInTransaction).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });

  it('sends nothing when the Chat holds no live Run', async () => {
    const execute = vi.fn(() => Promise.resolve([]));
    vi.spyOn(RunsRepository.prototype, 'findActiveByChatId').mockResolvedValue(
      undefined,
    );

    await notifyLiveRunSteering(
      asDouble<Db>({ execute }),
      { chatId: 'chat-id', userId: 'user-id' },
      'steer',
      runWait,
    );

    expect(execute).not.toHaveBeenCalled();
  });
});

describe('signalEligibleMessage', () => {
  const chat = { chatId: 'chat-id', userId: 'user-id' };

  const awaitingRun: Run = {
    ...liveRun,
    status: 'awaiting_jobs',
    activeAttemptId: null,
    awaiting: {
      kind: 'jobs',
      toolCallId: 'tool-call-id',
      toolInput: { jobs: ['job-id'] },
      jobIds: ['job-id'],
      deadline: '2026-10-27T01:00:00.000Z',
    },
  };

  function setup(live: Run | undefined, eligible: boolean) {
    const execute = vi.fn(() => Promise.resolve([]));
    const wakeForChatInTransaction = vi.fn(() => Promise.resolve(true));
    const tx = asDouble<Db>({ execute });

    vi.spyOn(RunsRepository.prototype, 'findActiveByChatId').mockResolvedValue(
      live,
    );

    const hasEligible = vi
      .spyOn(ChatMessageDeliveriesRepository.prototype, 'hasEligible')
      .mockResolvedValue(eligible);

    return {
      tx,
      execute,
      wakeForChatInTransaction,
      hasEligible,
      signal: (itemId?: string) =>
        signalEligibleMessage(tx, chat, { wakeForChatInTransaction }, itemId),
    };
  }

  it('sends the steer pointer to the worker of a live Run', async () => {
    const { signal, execute, wakeForChatInTransaction, hasEligible } = setup(
      liveRun,
      true,
    );

    await expect(signal('item-id')).resolves.toBe(true);

    expect(hasEligible).toHaveBeenCalledExactlyOnceWith(liveRun, 'item-id');
    expect(JSON.stringify(execute.mock.calls)).toContain(
      JSON.stringify(JSON.stringify({ runId: liveRun.id, kind: 'steer' })),
    );
    expect(wakeForChatInTransaction).not.toHaveBeenCalled();
  });

  it('wakes a Run that waits on a job', async () => {
    const { tx, signal, execute, wakeForChatInTransaction } = setup(
      awaitingRun,
      true,
    );

    await signal();

    expect(wakeForChatInTransaction).toHaveBeenCalledExactlyOnceWith(tx, {
      ...chat,
      kind: 'steer',
    });
    expect(execute).not.toHaveBeenCalled();
  });

  it.each<[string, Run | undefined, boolean, boolean | undefined]>([
    ['a running Run that cannot take the message', liveRun, false, false],
    ['a waiting Run that cannot take the message', awaitingRun, false, false],
    [
      'a Run that waits on a usage limit',
      { ...liveRun, status: 'awaiting_quota' },
      true,
      // The Run takes the message after its wake.
      true,
    ],
    [
      'a Run that the owner stopped',
      { ...liveRun, cancelRequestedAt: now },
      true,
      false,
    ],
    ['a Chat with no live Run', undefined, true, undefined],
  ])('sends nothing to %s', async (_case, live, eligible, taken) => {
    const { signal, execute, wakeForChatInTransaction } = setup(live, eligible);

    await expect(signal('item-id')).resolves.toBe(taken);

    expect(execute).not.toHaveBeenCalled();
    expect(wakeForChatInTransaction).not.toHaveBeenCalled();
  });
});
