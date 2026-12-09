import { drizzle } from 'drizzle-orm/postgres-js';

import { ChatsRepository } from '../chats/chats-repository';
import {
  type BashMonitor,
  type Chat,
  type ChatDelivery,
  type ChatJob,
} from '../db/schema';
import { type Db, type TenantRunner } from '../db/tenant-db.service';
import { type BashMonitorObserver } from '../jobs/bash-monitor-observer.service';
import { type QueueConsumer } from '../queue/queue';
import { asDouble } from '../testing/support';
import { BashMonitorRunService } from './bash-monitor-run.service';
import * as batches from './job-notices/monitor-batch-store';
import * as allowance from './job-notices/monitor-wake-allowance';

const scope = { chatId: 'chat', ownerUserId: 'owner' };

const trigger = {
  chatId: scope.chatId,
  userId: scope.ownerUserId,
  runId: '11111111-1111-4111-8111-111111111111',
  userMessage: { id: 'message' },
};

const row = asDouble<BashMonitor>({
  ...scope,
  id: 'monitor',
  batchId: 'batch',
  state: 'active',
  expiresAt: new Date('2100-01-01T00:00:00Z'),
  stdoutReported: 4,
  stdoutObserved: 12,
  stdoutTruncated: false,
  stderrReported: 20,
  stderrObserved: 31,
  stderrTruncated: true,
});

const job = asDouble<ChatJob>({
  ...scope,
  id: 'job-row',
  kind: 'bash',
  seq: 4,
  daemonInstanceId: 'daemon',
  daemonJobId: 'source',
});

const item = asDouble<ChatDelivery>({
  ...scope,
  id: 'batch',
  producer: 'monitor',
  state: 'pending',
  parts: [],
});

function fixture() {
  const tx: Db = drizzle.mock();
  const tenantDb: TenantRunner = { runAs: (_owner, work) => work(tx) };

  const allowedBatches = vi
    .fn<BashMonitorObserver['allowedBatches']>()
    .mockResolvedValue([{ row, job, item }]);

  const readExcerpt = vi
    .fn<BashMonitorObserver['readExcerpt']>()
    .mockImplementation((_job, range) =>
      Promise.resolve({
        text: range.stream === 'stdout' ? 'stdout' : '',
        reportedThrough: range.stream === 'stdout' ? 11 : 31,
        unavailable: range.stream === 'stderr',
        omitted: true,
      }),
    );

  const schedule = vi.fn<BashMonitorObserver['schedule']>().mockResolvedValue();

  const observer = asDouble<BashMonitorObserver>({
    allowedBatches,
    readExcerpt,
    schedule,
  });

  const lock = vi
    .spyOn(ChatsRepository.prototype, 'lock')
    .mockResolvedValue(asDouble<Chat>({ archivedAt: null }));

  const complete = vi.spyOn(batches, 'completeBatch').mockResolvedValue(true);
  vi.spyOn(allowance, 'nextMonitorWakeAt').mockResolvedValue(new Date(0));

  const service = new BashMonitorRunService(
    asDouble<QueueConsumer>({}),
    tenantDb,
    observer,
    {
      createHostRun: vi.fn(),
      resolveMonitorRunSettings: vi.fn(),
      dispatchHostRun: vi.fn(),
    },
  );

  return { service, tx, allowedBatches, readExcerpt, schedule, complete, lock };
}

afterEach(() => vi.restoreAllMocks());

it('prepares exact stream ranges and publishes only the successfully committed batch', async () => {
  const { service, tx, readExcerpt, complete } = fixture();
  const prepared = await service.prepare(trigger);
  const published = await service.commit(tx, trigger, prepared);

  expect(readExcerpt.mock.calls).toEqual([
    [job, { stream: 'stdout', start: 4, end: 12 }],
    [job, { stream: 'stderr', start: 20, end: 31 }],
  ]);
  expect(complete).toHaveBeenCalledWith(
    tx,
    row,
    { stdout: 11, stderr: 31 },
    { runId: trigger.runId, messageId: 'message' },
  );
  expect(published).toHaveLength(1);
  expect(published[0]?.data.text).toContain(
    'job://bash-4/stdout captured bytes [4, 11): some output omitted.\nstdout',
  );
  expect(published[0]?.data.text).toContain(
    'job://bash-4/stderr captured bytes [20, 31): output unavailable.',
  );
  complete.mockResolvedValueOnce(false);
  await expect(service.commit(tx, trigger, prepared)).resolves.toEqual([]);
});

it.each([
  { batchId: 'replacement' },
  { stdoutReported: 5 },
  { stderrReported: 21 },
  { stdoutObserved: 13 },
  { stderrObserved: 32 },
  { stdoutTruncated: true },
  { stderrTruncated: false },
])(
  'does not disclose a stale prepared range after change %j',
  async (change) => {
    const { service, tx, allowedBatches, complete, schedule } = fixture();
    const prepared = await service.prepare(trigger);
    const current = { ...row, ...change };

    allowedBatches.mockResolvedValueOnce([{ row: current, job, item }]);
    await expect(service.commit(tx, trigger, prepared)).resolves.toEqual([]);
    expect(complete).not.toHaveBeenCalled();
    expect(schedule).toHaveBeenCalledOnce();
    expect(schedule.mock.calls[0]?.slice(0, 3)).toEqual([
      tx,
      current,
      'deliver',
    ]);
  },
);

it.each([{ daemonInstanceId: 'other-instance' }, { daemonJobId: 'other-job' }])(
  'refuses an excerpt from replaced source %j',
  async (change) => {
    const { service, tx, allowedBatches, complete } = fixture();
    const prepared = await service.prepare(trigger);

    allowedBatches.mockResolvedValueOnce([
      { row, job: { ...job, ...change }, item },
    ]);
    await expect(service.commit(tx, trigger, prepared)).resolves.toEqual([]);
    expect(complete).not.toHaveBeenCalled();
  },
);

it('cannot commit after expiry, withdrawal, denial, or archive removes eligibility', async () => {
  const { service, tx, allowedBatches, complete, lock } = fixture();
  const prepared = await service.prepare(trigger);

  allowedBatches.mockResolvedValueOnce([]);
  await expect(service.commit(tx, trigger, prepared)).resolves.toEqual([]);
  lock.mockResolvedValueOnce(asDouble<Chat>({ archivedAt: new Date() }));
  await expect(service.commit(tx, trigger, prepared)).resolves.toEqual([]);
  expect(complete).not.toHaveBeenCalled();
});
