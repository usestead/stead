import { Logger } from '@nestjs/common';
import { drizzle } from 'drizzle-orm/postgres-js';

import { BUILT_IN_DEFAULTS } from '../instance-config/stead-config-defaults';
import { InstanceConfigService } from '../instance-config/instance-config.service';
import { type Queue } from '../queue/queue';
import { type Db, TenantDbService } from '../db/tenant-db.service';
import * as writtenTurn from './chat-messages/written-turn';
import {
  CHAT_MESSAGE_REPLIES_QUEUE,
  TELEGRAM_REPLIES_QUEUE,
  runsQueueDefinition,
  type RunJob,
} from './run-queues';
import * as replyFinalizer from './run-reply-finalizer';
import { RunDispatchService } from './run-dispatch.service';
import { RunEventsRepository, RunsRepository } from './runs-repository';
import { ChatsRepository } from '../chats/chats-repository';
import { type Chat, type Run } from '../db/schema';
import { type SteadConfig } from '../instance-config/stead-config';
import { asDouble } from '../testing/support';

const job: RunJob = {
  runId: 'run-1',
  chatId: 'chat-1',
  userId: 'user-1',
  modelId: 'model-1',
  userMessage: { id: 'message-1', seq: 1, parts: [] },
};

function config(): InstanceConfigService {
  return { config: BUILT_IN_DEFAULTS, productUserAgent: 'stead/test' };
}

function tenantDb(failure = new Error('unused transaction')): TenantDbService {
  return new TenantDbService({
    transaction: <_T>() => Promise.reject(failure),
  });
}

function queue(): Queue {
  return {
    ensureQueue: () => Promise.resolve(),
    enqueue: () => Promise.resolve('job-1'),
    consume: () => Promise.resolve('consumer-1'),
    schedule: () => Promise.resolve(),
    unschedule: () => Promise.resolve(),
    cancel: () => Promise.resolve(),
    jobState: () => Promise.resolve('absent'),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('RunDispatchService', () => {
  it('enqueues each run under its own id on the configured runs queue', async () => {
    const q = queue();
    const enqueue = vi.spyOn(q, 'enqueue');
    const service = new RunDispatchService(q, config(), tenantDb());
    const runsQueue = runsQueueDefinition(BUILT_IN_DEFAULTS);

    await service.dispatch(job);
    await service.dispatch({ ...job, runId: 'run-2' });

    expect(enqueue).toHaveBeenNthCalledWith(1, runsQueue, job, {
      id: 'run-1',
    });
    expect(enqueue).toHaveBeenNthCalledWith(
      2,
      runsQueue,
      { ...job, runId: 'run-2' },
      { id: 'run-2' },
    );
  });

  it('rejects a transaction whose queue id was already used', async () => {
    const q = queue();
    vi.spyOn(q, 'enqueue').mockResolvedValue(null);
    const service = new RunDispatchService(q, config(), tenantDb());

    await expect(
      service.enqueueInTransaction(drizzle.mock(), job),
    ).rejects.toBeInstanceOf(Error);
  });

  it('fails the run transactionally when enqueue fails', async () => {
    const enqueueFailure = new Error('queue send failed');
    const db = tenantDb();
    const tx: Db = drizzle.mock();

    const runAs = vi
      .spyOn(db, 'runAs')
      .mockImplementation(
        <T>(_userId: string, callback: (scoped: Db) => Promise<T>) =>
          callback(tx),
      );

    const markFinished = vi
      .spyOn(RunsRepository.prototype, 'markFinished')
      .mockResolvedValue(undefined);

    const q = queue();
    const enqueue = vi.spyOn(q, 'enqueue');
    enqueue.mockRejectedValue(enqueueFailure);
    const service = new RunDispatchService(q, config(), db);

    await expect(service.dispatch(job)).rejects.toBe(enqueueFailure);
    expect(enqueue).toHaveBeenCalledWith(
      runsQueueDefinition(BUILT_IN_DEFAULTS),
      job,
      { id: 'run-1' },
    );
    expect(runAs).toHaveBeenCalledWith('user-1', expect.any(Function));
    // The owner-scoped callback actually runs: the run is failed with the
    // generic message, never the raw infra error.
    expect(markFinished).toHaveBeenCalledWith('run-1', 'user-1', 'failed', {
      error: { message: 'Could not queue the run for execution.' },
    });
  });

  /** A Run that the failed enqueue ends, in a transaction with savepoints. */
  function unqueued(failed: Run | undefined) {
    const db = tenantDb();
    const savepoint = asDouble<Db>({});

    const tx = asDouble<Db>({
      transaction: <T>(work: (scoped: Db) => Promise<T>) => work(savepoint),
    });

    vi.spyOn(db, 'runAs').mockImplementation(
      <T>(_userId: string, callback: (scoped: Db) => Promise<T>) =>
        callback(tx),
    );
    vi.spyOn(RunsRepository.prototype, 'markFinished').mockResolvedValue(
      failed,
    );

    const finalize = vi
      .spyOn(replyFinalizer, 'finalizeRunReply')
      .mockResolvedValue(undefined);

    const append = vi
      .spyOn(RunEventsRepository.prototype, 'append')
      .mockResolvedValue(asDouble({}));

    const q = queue();
    const failure = new Error('queue send failed');
    const enqueue = vi.spyOn(q, 'enqueue').mockRejectedValueOnce(failure);
    const service = new RunDispatchService(q, config(), db);

    return { tx, savepoint, finalize, append, enqueue, failure, service };
  }

  it('settles an unqueued Run with its reply, its event, and the reply it owes', async () => {
    const { tx, savepoint, finalize, append, enqueue, failure, service } =
      unqueued(endedRun);

    vi.spyOn(writtenTurn, 'writtenTurnOf').mockResolvedValue(turn);

    await expect(service.dispatch(job)).rejects.toBe(failure);

    expect(finalize).toHaveBeenCalledExactlyOnceWith(tx, {
      run: endedRun,
      status: 'failed',
      models: BUILT_IN_DEFAULTS.models,
    });
    expect(append).toHaveBeenCalledExactlyOnceWith('run-1', 'run.failed', {
      status: 'failed',
      message: 'Could not queue the run for execution.',
    });
    expect(finalize).toHaveBeenCalledBefore(append);
    expect(enqueue).toHaveBeenLastCalledWith(
      CHAT_MESSAGE_REPLIES_QUEUE,
      { runId: 'run-1', userId: 'user-1' },
      { tx: savepoint, id: 'run-1' },
    );
  });

  it('writes nothing when another writer ended the unqueued Run', async () => {
    const { finalize, append, enqueue, failure, service } = unqueued(undefined);

    await expect(service.dispatch(job)).rejects.toBe(failure);

    expect(finalize).not.toHaveBeenCalled();
    expect(append).not.toHaveBeenCalled();
    expect(enqueue).toHaveBeenCalledOnce();
  });

  it('keeps the Run failed when the queue also refuses the job of its reply', async () => {
    const { append, enqueue, failure, service } = unqueued(endedRun);
    vi.spyOn(writtenTurn, 'writtenTurnOf').mockResolvedValue(turn);
    enqueue.mockRejectedValueOnce(new Error('still down'));
    const log = vi.spyOn(Logger.prototype, 'error').mockReturnValue();

    // The caller gets the failure of the Run, and the log has both.
    await expect(service.dispatch(job)).rejects.toBe(failure);

    expect(append).toHaveBeenCalledOnce();
    expect(enqueue).toHaveBeenCalledTimes(2);
    // The log names the kind of the failure, and not its text.
    expect(log).toHaveBeenLastCalledWith(
      'Could not enqueue the reply that Run run-1 owes to another Chat: Error',
    );
  });
});

/** An ended Run that a written message started. */
const endedRun = asDouble<Run>({
  id: 'run-1',
  userId: 'user-1',
  origin: 'agent',
  sourceRunId: null,
  status: 'failed',
});

const turn = asDouble<writtenTurn.WrittenTurn>({ runIds: ['run-1'] });

describe('RunDispatchService.enqueueMessageReply', () => {
  const tx = asDouble<Db>({});

  function service() {
    const q = queue();
    const enqueue = vi.spyOn(q, 'enqueue');

    return {
      enqueue,
      dispatch: new RunDispatchService(q, config(), tenantDb()),
    };
  }

  it.each(['completed', 'failed', 'expired'] as const)(
    'enqueues one job named by the %s Run, in the transaction of its end',
    async (status) => {
      const written = vi
        .spyOn(writtenTurn, 'writtenTurnOf')
        .mockResolvedValue(turn);

      const run = { ...endedRun, status };
      const { enqueue, dispatch } = service();
      // The queue answers `null` when it already holds the job of this Run.
      enqueue.mockResolvedValue(null);

      await dispatch.enqueueMessageReply(tx, run);

      expect(written).toHaveBeenCalledExactlyOnceWith(tx, run);
      expect(enqueue).toHaveBeenCalledExactlyOnceWith(
        CHAT_MESSAGE_REPLIES_QUEUE,
        { runId: 'run-1', userId: 'user-1' },
        { tx, id: 'run-1' },
      );
    },
  );

  it('enqueues nothing for a cancelled Run', async () => {
    vi.spyOn(writtenTurn, 'writtenTurnOf').mockResolvedValue(turn);
    const { enqueue, dispatch } = service();

    await dispatch.enqueueMessageReply(tx, {
      ...endedRun,
      status: 'cancelled',
    });

    expect(enqueue).not.toHaveBeenCalled();
  });

  it('enqueues nothing for a Run that answers no written message', async () => {
    vi.spyOn(writtenTurn, 'writtenTurnOf').mockResolvedValue(undefined);
    const { enqueue, dispatch } = service();

    await dispatch.enqueueMessageReply(tx, endedRun);

    expect(enqueue).not.toHaveBeenCalled();
  });

  it('reads nothing for a Run that the owner started', async () => {
    const { enqueue, dispatch } = service();

    // `tx` has no method, so a query would throw.
    await dispatch.enqueueMessageReply(tx, {
      ...endedRun,
      origin: 'owner',
      status: 'completed',
    });

    expect(enqueue).not.toHaveBeenCalled();
  });

  it('gives a refused enqueue to the caller, whose settlement then rolls back', async () => {
    vi.spyOn(writtenTurn, 'writtenTurnOf').mockResolvedValue(turn);
    const { enqueue, dispatch } = service();
    enqueue.mockRejectedValue(new Error('queue send failed'));

    await expect(dispatch.enqueueMessageReply(tx, endedRun)).rejects.toThrow(
      'queue send failed',
    );
  });

  describe('the replies that a Run owes to Telegram', () => {
    const telegram = { token: '1:a', botId: '1', apiOrigin: 'https://x' };
    const tx: Db = drizzle.mock();

    async function end(
      run: Partial<Run>,
      {
        surface = 'telegram',
        channels = { telegram },
      }: {
        surface?: Chat['ownerSurface'] | null;
        channels?: SteadConfig['channels'];
      } = {},
    ) {
      vi.spyOn(writtenTurn, 'writtenTurnOf').mockResolvedValue(undefined);

      const find = vi
        .spyOn(ChatsRepository.prototype, 'findById')
        .mockResolvedValue(
          surface === null
            ? undefined
            : asDouble<Chat>({ ownerSurface: surface }),
        );

      const q = queue();
      const enqueue = vi.spyOn(q, 'enqueue');

      await new RunDispatchService(
        q,
        {
          config: { ...BUILT_IN_DEFAULTS, channels },
          productUserAgent: 'stead/test',
        },
        tenantDb(),
      ).enqueueMessageReply(
        tx,
        asDouble<Run>({
          id: 'run-1',
          chatId: 'chat-1',
          userId: 'user-1',
          kind: 'turn',
          status: 'completed',
          ...run,
        }),
      );

      return { enqueue, find };
    }

    it.each(['completed', 'failed', 'expired'] as const)(
      'are enqueued under the Run id in the transaction of its end: %s',
      async (status) => {
        const { enqueue, find } = await end({ status });

        expect(find).toHaveBeenCalledWith('chat-1', 'user-1');
        expect(enqueue).toHaveBeenCalledExactlyOnceWith(
          TELEGRAM_REPLIES_QUEUE,
          { runId: 'run-1', userId: 'user-1', part: 0, rateLimits: 0 },
          { tx, id: 'run-1' },
        );
      },
    );

    it.each([
      ['a cancelled Run', { status: 'cancelled' as const }, {}],
      ['a compaction Run', { kind: 'compaction' as const }, {}],
      ['a Chat last used on the web', {}, { surface: 'web' as const }],
      ['a Chat that is gone', {}, { surface: null }],
      ['an installation without a bot', {}, { channels: {} }],
    ])('are none for %s', async (_name, run, state) => {
      const { enqueue } = await end(run, state);

      expect(enqueue).not.toHaveBeenCalled();
    });
  });
});
