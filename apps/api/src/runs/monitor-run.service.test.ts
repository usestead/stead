import { drizzle } from 'drizzle-orm/postgres-js';

import { ChatsRepository } from '../chats/chats-repository';
import type { AuthoredContextItemPart } from '../chats/context-item';
import {
  type BashMonitor,
  type Chat,
  type ChatDelivery,
  type ChatJob,
  type Run,
} from '../db/schema';
import { type PermissionMode } from '../db/schema/permission-mode';
import { type Db, type TenantRunner } from '../db/tenant-db.service';
import { type BashMonitorObserver } from '../jobs/bash-monitor-observer.service';
import { BashMonitorSource } from '../jobs/bash-registry/bash-monitor-source';
import { BashMonitorStore } from '../jobs/bash-registry/bash-monitor-store';
import { asDouble } from '../testing/support';
import { type JobNoticeRunService } from './job-notice-run.service';
import * as messageRunMode from './chat-messages/message-run-mode';
import { MonitorRunService } from './monitor-run.service';
import { MonitorRegistry } from './monitor-registry';
import { MonitorStore } from './monitor-store';
import type { MonitorBatch, MonitorSource } from './monitor-source';
import * as batches from './job-notices/monitor-batch-store';
import * as allowance from './job-notices/monitor-wake-allowance';
import { RunsRepository } from './runs-repository';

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
  eligibleAt: new Date(0),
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

  const source = new BashMonitorSource({
    allowsSource: vi.fn(),
    arrange: vi.fn(),
    enqueueBatch: vi.fn(),
    allowedBatches,
    readExcerpt,
    schedule,
  });

  const advance = vi
    .spyOn(BashMonitorStore.prototype, 'advanceBatch')
    .mockResolvedValue(undefined);

  return {
    ...runFixture(new MonitorRegistry([source])),
    allowedBatches,
    readExcerpt,
    schedule,
    advance,
  };
}

function runFixture(source: MonitorRegistry) {
  const tx: Db = drizzle.mock();
  const tenantDb: TenantRunner = { runAs: (_owner, work) => work(tx) };

  const lock = vi
    .spyOn(ChatsRepository.prototype, 'lock')
    .mockResolvedValue(asDouble<Chat>({ archivedAt: null }));

  vi.spyOn(MonitorStore.prototype, 'hasRetirable').mockResolvedValue(true);

  const complete = vi.spyOn(batches, 'completeBatch').mockResolvedValue(true);

  vi.spyOn(allowance, 'nextMonitorWakeAt').mockResolvedValue(new Date(0));

  const resolveStoredRunSettings =
    vi.fn<JobNoticeRunService['resolveStoredRunSettings']>();

  const service = new MonitorRunService(tenantDb, source, {
    createHostRun: vi.fn(),
    resolveStoredRunSettings,
    dispatchHostRun: vi.fn(),
    startAfterRunCompletion: vi.fn(),
  });

  return { service, tx, complete, lock, resolveStoredRunSettings };
}

afterEach(() => vi.restoreAllMocks());

it('commits opaque notice content and a cursor from a non-Bash source', async () => {
  const notice: AuthoredContextItemPart = {
    type: 'data-context',
    data: {
      v: 1,
      producer: 'monitor',
      form: 'notice',
      runId: trigger.runId,
      payload: { count: 3 },
      text: '3 items changed',
    },
  };

  const advance = vi
    .fn<Awaited<ReturnType<MonitorBatch['prepare']>>['advance']>()
    .mockResolvedValue();

  const batch: MonitorBatch = {
    monitorId: 'monitor',
    source: 'fixture://source',
    delivery: item,
    eligibleAt: new Date(0),
    revision: 'revision-3',
    retry: vi.fn(),
    prepare: () => Promise.resolve({ item: notice, advance }),
  };

  const { service, tx, complete } = runFixture(
    new MonitorRegistry([
      asDouble<MonitorSource>({
        kind: 'bash',
        attach: vi.fn(),
        batches: () => Promise.resolve([batch]),
      }),
    ]),
  );

  await expect(service.pendingSources(tx, scope)).resolves.toEqual(
    new Map([['batch', { id: 'monitor', source: 'fixture://source' }]]),
  );
  await expect(service.boundaryItems(tx, scope, false)).resolves.toEqual([
    item,
  ]);

  const prepared = await service.prepare(trigger);
  expect(advance).not.toHaveBeenCalled();
  await expect(
    service.commit(tx, trigger, prepared, () => true),
  ).resolves.toEqual([notice]);
  expect(advance).toHaveBeenCalledWith(tx);
  expect(complete).toHaveBeenCalledBefore(advance);
});

it('checks only the named idle wake against database time', async () => {
  const { service, tx, allowedBatches, schedule } = fixture();
  const now = new Date('2030-01-01T00:00:00Z');
  vi.spyOn(ChatsRepository.prototype, 'transactionNow').mockResolvedValue(now);
  vi.spyOn(RunsRepository.prototype, 'findLatestByChatId').mockResolvedValue(
    undefined,
  );

  await service.tryIdle(scope, { monitorId: row.id, due: now.getTime() });

  expect(allowedBatches).toHaveBeenCalledExactlyOnceWith(tx, scope, now, {
    monitorId: row.id,
  });
  expect(schedule).not.toHaveBeenCalled();
});

it('prepares exact stream ranges and publishes only the successfully committed batch', async () => {
  const { service, tx, readExcerpt, complete, advance } = fixture();
  const prepared = await service.prepare(trigger);
  const published = await service.commit(tx, trigger, prepared, () => true);

  expect(readExcerpt.mock.calls).toEqual([
    [job, { stream: 'stdout', start: 4, end: 12 }],
    [job, { stream: 'stderr', start: 20, end: 31 }],
  ]);
  expect(complete).toHaveBeenCalledWith(tx, scope, {
    id: 'batch',
    monitorId: 'monitor',
    runId: trigger.runId,
    messageId: 'message',
  });
  expect(advance).toHaveBeenCalledWith(row, { stdout: 11, stderr: 31 });
  expect(complete).toHaveBeenCalledBefore(advance);
  expect(published).toHaveLength(1);
  expect(published[0]?.data.text).toContain(
    'job://bash-4/stdout captured bytes [4, 11): some output omitted.\nstdout',
  );
  expect(published[0]?.data.text).toContain(
    'job://bash-4/stderr captured bytes [20, 31): output unavailable.',
  );
  complete.mockResolvedValueOnce(false);
  await expect(
    service.commit(tx, trigger, prepared, () => true),
  ).resolves.toEqual([]);
  expect(advance).toHaveBeenCalledTimes(1);
});

it.each([
  { batchId: 'replacement' },
  { stdoutReported: 5 },
  { stderrReported: 21 },
  { stdoutTruncated: true },
  { stderrTruncated: false },
])(
  'does not disclose a stale prepared range after change %j',
  async (change) => {
    const { service, tx, allowedBatches, complete, schedule } = fixture();
    const prepared = await service.prepare(trigger);
    const current = { ...row, ...change };

    allowedBatches.mockResolvedValueOnce([
      { row: current, job, item: { ...item, id: current.batchId ?? item.id } },
    ]);
    await expect(
      service.commit(tx, trigger, prepared, () => true),
    ).resolves.toEqual([]);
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
    await expect(
      service.commit(tx, trigger, prepared, () => true),
    ).resolves.toEqual([]);
    expect(complete).not.toHaveBeenCalled();
  },
);

it('cannot commit after expiry, withdrawal, denial, or archive removes eligibility', async () => {
  const { service, tx, allowedBatches, complete, lock } = fixture();
  const prepared = await service.prepare(trigger);

  allowedBatches.mockResolvedValueOnce([]);
  await expect(
    service.commit(tx, trigger, prepared, () => true),
  ).resolves.toEqual([]);
  lock.mockResolvedValueOnce(asDouble<Chat>({ archivedAt: new Date() }));
  await expect(
    service.commit(tx, trigger, prepared, () => true),
  ).resolves.toEqual([]);
  expect(complete).not.toHaveBeenCalled();
});

it.each<[PermissionMode, PermissionMode]>([
  ['bypass', 'default'],
  ['default', 'default'],
  ['read-only', 'read-only'],
])(
  'a monitor Run in a Chat the owner used in %s takes %s',
  async (accepted, expected) => {
    const { service, tx, resolveStoredRunSettings } = fixture();
    const now = new Date('2026-11-23T13:00:00.000Z');
    vi.spyOn(messageRunMode, 'latestOwnerMode').mockResolvedValue(accepted);
    vi.spyOn(RunsRepository.prototype, 'findLatestByChatId').mockResolvedValue(
      asDouble<Run>({ status: 'completed' }),
    );

    await service.inspectionDelay(
      tx,
      asDouble<Chat>({
        id: scope.chatId,
        ownerUserId: scope.ownerUserId,
        modelSelection: null,
      }),
      now,
    );

    expect(resolveStoredRunSettings).toHaveBeenCalledExactlyOnceWith(
      expected,
      null,
      now,
    );
  },
);

it('a monitor starts no Run in a Chat without an owner-accepted mode', async () => {
  const { service, tx, resolveStoredRunSettings } = fixture();
  vi.spyOn(messageRunMode, 'latestOwnerMode').mockResolvedValue(undefined);
  vi.spyOn(RunsRepository.prototype, 'findLatestByChatId').mockResolvedValue(
    asDouble<Run>({ status: 'completed' }),
  );

  await expect(
    service.inspectionDelay(tx, asDouble<Chat>({ id: 'chat' }), new Date()),
  ).resolves.toBe('run_unavailable');
  expect(resolveStoredRunSettings).not.toHaveBeenCalled();
});
