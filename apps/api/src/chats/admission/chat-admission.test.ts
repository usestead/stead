/**
 * The single-flight part of admission (durable-runs): what counts as a live
 * blocking Run, and the bounded job-state read that decides it. The stuck-Run
 * expiry itself is covered by the follow-up integration suite; these are the
 * branches that pick between 409 and expiry.
 */

import { ConflictException } from '@nestjs/common';

import { type Run } from '../../db/schema';
import { type Db } from '../../db/tenant-db.service';
import { type InstanceConfigReader } from '../../instance-config/instance-config.service';
import { BUILT_IN_DEFAULTS } from '../../instance-config/stead-config-defaults';
import { type JobState } from '../../queue/queue';
import { type RunDispatcher } from '../../runs/run-dispatch.service';
import * as replyFinalizer from '../../runs/run-reply-finalizer';
import { type RunWaitService } from '../../runs/run-wait.service';
import {
  RunEventsRepository,
  RunsRepository,
} from '../../runs/runs-repository';
import { asDouble } from '../../testing/support';
import { clearActiveRunSlot } from './chat-admission';

const now = new Date('2026-10-27T00:00:00.000Z');

const blockingRun: Run = {
  id: 'run-blocking',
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

function makeApi(state: JobState) {
  // Every repository call is prototype-spied; the transaction handle only has
  // to exist for `new RunsRepository(tx)` / `new RunEventsRepository(tx)`.
  const tx = asDouble<Db>({});

  const jobState = vi.fn<RunDispatcher['jobState']>(() =>
    Promise.resolve(state),
  );

  const runWait: Pick<
    RunWaitService,
    'wakeForChatInTransaction' | 'wakeInTransaction'
  > = {
    wakeForChatInTransaction: vi.fn(() => Promise.resolve(false)),
    wakeInTransaction: vi.fn(() => Promise.resolve(false)),
  };

  const findActiveByChatId = vi
    .spyOn(RunsRepository.prototype, 'findActiveByChatId')
    .mockResolvedValue(blockingRun);

  const markFinished = vi.spyOn(RunsRepository.prototype, 'markFinished');
  const append = vi.spyOn(RunEventsRepository.prototype, 'append');
  const instanceConfig: InstanceConfigReader = { config: BUILT_IN_DEFAULTS };
  const enqueueMessageReplyInSavepoint = vi.fn(() => Promise.resolve());
  const dispatch = { jobState, enqueueMessageReplyInSavepoint };

  const slot = {
    tx,
    chatId: blockingRun.chatId,
    userId: blockingRun.userId,
    dispatch,
    instanceConfig,
    runWait,
  };

  return {
    slot,
    jobState,
    enqueueMessageReplyInSavepoint,
    findActiveByChatId,
    markFinished,
    append,
    runWait,
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('clearActiveRunSlot', () => {
  it('refuses the Chat while the blocking Run’s job is retrying', async () => {
    const { slot, markFinished } = makeApi('retrying');

    await expect(clearActiveRunSlot(slot)).rejects.toMatchObject({
      constructor: ConflictException,
      message: 'Another run is already in flight for this chat',
    });
    expect(markFinished).not.toHaveBeenCalled();
  });

  it('clears the job-state read timeout once the state arrives', async () => {
    vi.useFakeTimers();
    const { slot } = makeApi('active');

    // The live state still refuses the Chat, but the bounded wait that
    // produced it must not leave its timer behind.
    await expect(clearActiveRunSlot(slot)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(vi.getTimerCount()).toBe(0);
  });
  it('reads the recorded current job without initial grace', async () => {
    const { slot, jobState, findActiveByChatId } = makeApi('active');
    const currentJobId = 'wake-job-uuid';
    findActiveByChatId.mockResolvedValue({
      ...blockingRun,
      currentJobId,
    });

    await expect(clearActiveRunSlot(slot)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(jobState).toHaveBeenCalledWith(currentJobId);
  });
  it('expires a recorded job immediately when queue state is absent', async () => {
    const { slot, jobState, findActiveByChatId, markFinished } =
      makeApi('absent');

    markFinished.mockResolvedValue(undefined);
    const currentJobId = 'missing-wake-job';
    findActiveByChatId.mockResolvedValue({
      ...blockingRun,
      startedAt: new Date(),
      currentJobId,
    });

    await clearActiveRunSlot(slot);

    expect(jobState).toHaveBeenCalledWith(currentJobId);
    expect(markFinished).toHaveBeenCalledWith(
      blockingRun.id,
      blockingRun.userId,
      'expired',
      expect.anything(),
    );
  });
  it('enqueues what the expired Run owes to another Chat, after its event', async () => {
    const { slot, enqueueMessageReplyInSavepoint, markFinished, append } =
      makeApi('absent');

    const expired: Run = { ...blockingRun, status: 'expired' };
    markFinished.mockResolvedValue(expired);
    append.mockResolvedValue(asDouble({}));
    vi.spyOn(replyFinalizer, 'finalizeRunReply').mockResolvedValue(undefined);

    await clearActiveRunSlot(slot);

    expect(append).toHaveBeenCalledWith(
      blockingRun.id,
      'run.expired',
      expect.anything(),
    );
    expect(enqueueMessageReplyInSavepoint).toHaveBeenCalledExactlyOnceWith(
      slot.tx,
      expired,
    );
    expect(append).toHaveBeenCalledBefore(enqueueMessageReplyInSavepoint);
  });
  it('enqueues nothing when another writer ended the Run first', async () => {
    const { slot, enqueueMessageReplyInSavepoint, markFinished } =
      makeApi('absent');

    markFinished.mockResolvedValue(undefined);

    await clearActiveRunSlot(slot);

    expect(enqueueMessageReplyInSavepoint).not.toHaveBeenCalled();
  });
  it('keeps the initial run job grace when its queue state is absent', async () => {
    const { slot, jobState, markFinished, findActiveByChatId } =
      makeApi('absent');

    findActiveByChatId.mockResolvedValue({
      ...blockingRun,
      startedAt: new Date(),
      currentJobId: null,
    });

    await expect(clearActiveRunSlot(slot)).rejects.toBeInstanceOf(
      ConflictException,
    );

    expect(jobState).toHaveBeenCalledWith(blockingRun.id);
    expect(markFinished).not.toHaveBeenCalled();
  });
});
