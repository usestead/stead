import { drizzle } from 'drizzle-orm/postgres-js';

import { BUILT_IN_DEFAULTS } from '../instance-config/stead-config-defaults';
import { InstanceConfigService } from '../instance-config/instance-config.service';
import { type Queue } from '../queue/queue';
import { type Db, TenantDbService } from '../db/tenant-db.service';
import { runsQueueDefinition, type RunJob } from './run-queues';
import { RunDispatchService } from './run-dispatch.service';
import { RunsRepository } from './runs-repository';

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
});
