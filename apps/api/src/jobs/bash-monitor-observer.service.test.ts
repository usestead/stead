import { create } from '@bufbuild/protobuf';
import { createClient, createRouterTransport } from '@connectrpc/connect';
import { Test } from '@nestjs/testing';
import { JobSchema, JobService, JobState } from '@workspace/machine-protocol';
import { drizzle } from 'drizzle-orm/postgres-js';

import { chatDeliveries, type BashMonitor, type ChatJob } from '../db/schema';
import {
  TenantDbService,
  type Db,
  type TenantRunner,
} from '../db/tenant-db.service';
import { InstanceConfigService } from '../instance-config/instance-config.service';
import { BUILT_IN_DEFAULTS } from '../instance-config/stead-config-defaults';
import { MachineConnector } from '../machines/machine-connector.service';
import { QUEUE, type Queue } from '../queue/queue';
import { asDouble } from '../testing/support';
import { TOOL_PERMISSION_POLICY } from '../tools/permission-policy.module';
import { compileToolPermissionMap } from '../tools/permissions';
import {
  BashMonitorObserver,
  BASH_MONITOR_QUEUE,
} from './bash-monitor-observer.service';
import { BashMonitorStore } from './bash-registry/bash-monitor-store';
import { ChatJobsRepository } from './chat-jobs.repository';

const at = new Date('2026-01-01T12:00:00Z');

const watch = asDouble<BashMonitor>({
  chatId: 'chat',
  ownerUserId: 'owner',
  id: 'watch',
  jobId: 'job-row',
  observeAt: at,
  expiresAt: new Date(at.getTime() + 60_000),
  batchId: null,
  eligibleAt: null,
});

const job = asDouble<ChatJob>({
  chatId: 'chat',
  ownerUserId: 'owner',
  id: 'job-row',
  state: 'running',
  kind: 'bash',
  seq: 1,
  daemonInstanceId: 'machine-pin',
  daemonJobId: 'source',
});

const pointer = {
  chatId: 'chat',
  ownerUserId: 'owner',
  id: 'watch',
  kind: 'observe',
  due: at.getTime(),
} as const;

async function fixture(allow = true) {
  const tx: Db = drizzle.mock();
  const owners: Array<string> = [];

  const tenant: TenantRunner = {
    runAs(userId, work) {
      owners.push(userId);

      return work(tx);
    },
  };

  const enqueue = vi.fn<Queue['enqueue']>();

  const getJob = vi.fn(() => ({
    job: create(JobSchema, {
      id: 'source',
      owner: 'owner',
      state: JobState.RUNNING,
      stdout: { bytes: 11n },
      stderr: { bytes: 19n, truncated: true },
    }),
  }));

  const client = createClient(
    JobService,
    createRouterTransport((router) => {
      router.service(JobService, { getJob });
    }),
  );

  const jobsClient = vi.fn(() =>
    Promise.resolve({
      client,
      instanceId: 'machine-pin',
      ended: Promise.resolve(),
      callOptions: () => ({}),
    }),
  );

  const policy = compileToolPermissionMap(
    {
      monitor: { allow: true },
      read: allow ? { allow: true } : { reject: true },
    },
    'monitor-observer-test',
  );

  const moduleRef = await Test.createTestingModule({
    providers: [
      BashMonitorObserver,
      { provide: QUEUE, useValue: { enqueue } },
      { provide: TenantDbService, useValue: tenant },
      { provide: MachineConnector, useValue: { jobsClient } },
      { provide: TOOL_PERMISSION_POLICY, useValue: policy },
      {
        provide: InstanceConfigService,
        useValue: {
          config: {
            ...BUILT_IN_DEFAULTS,
            tools: { ...BUILT_IN_DEFAULTS.tools, allowed: ['read'] },
          },
        },
      },
    ],
  }).compile();

  return {
    service: moduleRef.get(BashMonitorObserver),
    tx,
    owners,
    enqueue,
    getJob,
    jobsClient,
  };
}

function observedSource() {
  const expire = vi
    .spyOn(BashMonitorStore.prototype, 'expireDue')
    .mockResolvedValue();

  const find = vi
    .spyOn(BashMonitorStore.prototype, 'find')
    .mockResolvedValue(watch);

  const findJob = vi
    .spyOn(ChatJobsRepository.prototype, 'findById')
    .mockResolvedValue(job);

  const record = vi
    .spyOn(BashMonitorStore.prototype, 'record')
    .mockResolvedValue(undefined);

  const stop = vi
    .spyOn(BashMonitorStore.prototype, 'stop')
    .mockResolvedValue(true);

  return { expire, find, findJob, record, stop };
}

afterEach(() => vi.restoreAllMocks());

it('enqueues expiry and due observation in the owner transaction', async () => {
  const { enqueue, service, tx } = await fixture();

  await service.arrange(tx, watch);
  expect(enqueue.mock.calls).toEqual([
    [
      BASH_MONITOR_QUEUE,
      { ...pointer, kind: 'expire', due: watch.expiresAt.getTime() },
      {
        tx,
        startAfter: watch.expiresAt,
        singletonKey: `watch:expire:${watch.expiresAt.getTime()}`,
      },
    ],
    [
      BASH_MONITOR_QUEUE,
      pointer,
      { tx, startAfter: at, singletonKey: `watch:observe:${at.getTime()}` },
    ],
  ]);
  enqueue.mockClear();
  await service.arrange(tx, { ...watch, observeAt: null });
  expect(enqueue).toHaveBeenCalledOnce();
});

it('expires before sampling and ignores a replayed observation pointer', async () => {
  const { service, getJob, enqueue, owners } = await fixture();
  const { expire, record } = observedSource();

  await service.observe({ ...pointer, due: pointer.due - 1 });
  expect(expire).toHaveBeenCalledWith({
    ...pointer,
    due: pointer.due - 1,
  });
  expect(owners).toEqual(['owner']);
  expect(getJob).not.toHaveBeenCalled();
  expect(record).not.toHaveBeenCalled();
  expect(enqueue).not.toHaveBeenCalled();
});

it('checks standing access before sampling and retires a denied watch', async () => {
  const { service, getJob, enqueue } = await fixture(false);
  const { record, stop } = observedSource();

  await service.observe(pointer);
  expect(stop).toHaveBeenCalledWith(watch, 'denied');
  expect(getJob).not.toHaveBeenCalled();
  expect(record).not.toHaveBeenCalled();
  expect(enqueue).not.toHaveBeenCalled();
});

it('rechecks standing access after a successful Machine sample', async () => {
  const { service, getJob, enqueue } = await fixture();
  const { record, stop } = observedSource();
  const allows = service.allowsSource;

  vi.spyOn(service, 'allowsSource').mockImplementation(
    (source) => getJob.mock.calls.length === 0 && allows(source),
  );
  await service.observe(pointer);
  expect(getJob).toHaveBeenCalledOnce();
  expect(stop).toHaveBeenCalledWith(watch, 'denied');
  expect(record).not.toHaveBeenCalled();
  expect(enqueue).not.toHaveBeenCalled();
});

it('reschedules a live observation without recreating a batch rotated during sampling', async () => {
  const { service, getJob, owners, enqueue, tx } = await fixture();
  const { find, record } = observedSource();
  const next = new Date(at.getTime() + 2000);
  const batched = { ...watch, batchId: 'batch', eligibleAt: at };

  find.mockResolvedValue(batched);
  record.mockResolvedValue({
    row: { ...batched, batchId: 'rotated', observeAt: next },
    createdBatch: false,
  });
  await service.observe(pointer);
  expect(owners).toEqual(['owner', 'owner']);
  expect(getJob.mock.calls).toHaveLength(1);
  expect(record).toHaveBeenCalledWith(batched, {
    stdout: 11,
    stderr: 19,
    stdoutTruncated: false,
    stderrTruncated: true,
  });
  expect(enqueue.mock.calls).toEqual([
    [
      BASH_MONITOR_QUEUE,
      { ...pointer, due: next.getTime() },
      {
        tx,
        startAfter: next,
        singletonKey: `watch:observe:${next.getTime()}`,
      },
    ],
  ]);
});

it('writes and enqueues the first pending summary in the same transaction', async () => {
  const { service, enqueue, tx } = await fixture();
  const { record } = observedSource();
  const eligibleAt = new Date(at.getTime() + 5000);

  const values = vi
    .fn<(row: typeof chatDeliveries.$inferInsert) => Promise<void>>()
    .mockResolvedValue();

  const insert = vi
    .spyOn(tx, 'insert')
    .mockReturnValue(asDouble<ReturnType<Db['insert']>>({ values }));

  record.mockResolvedValue({
    row: { ...watch, observeAt: null, batchId: 'batch', eligibleAt },
    createdBatch: true,
  });
  await service.observe(pointer);
  expect(insert).toHaveBeenCalledWith(chatDeliveries);
  expect(values).toHaveBeenCalledWith({
    id: 'batch',
    chatId: 'chat',
    ownerUserId: 'owner',
    producer: 'monitor',
    senderRef: 'watch',
    mode: 'notice',
    settings: null,
    parts: [],
  });
  expect(enqueue.mock.calls).toEqual([
    [
      BASH_MONITOR_QUEUE,
      { ...pointer, kind: 'deliver', due: eligibleAt.getTime() },
      {
        tx,
        startAfter: eligibleAt,
        retryBackoff: false,
        retryDelay: 30,
        retryLimit: 240,
        singletonKey: `watch:deliver:batch:${eligibleAt.getTime()}`,
      },
    ],
  ]);
});

it('records terminal and unavailable observations without guessing bytes', async () => {
  const { service, getJob, jobsClient, enqueue } = await fixture();
  const { findJob, record } = observedSource();

  findJob.mockResolvedValueOnce({
    ...job,
    state: 'succeeded',
  });
  await service.observe(pointer);
  expect(jobsClient).not.toHaveBeenCalled();
  expect(record).toHaveBeenLastCalledWith(watch, 'settled');
  jobsClient.mockRejectedValueOnce(new Error('Machine disconnected'));
  await service.observe(pointer);
  expect(getJob).not.toHaveBeenCalled();
  expect(record).toHaveBeenLastCalledWith(watch, undefined);
  expect(enqueue).not.toHaveBeenCalled();
});

it('requeues the same observation without resetting its baseline or expiry', async () => {
  const { service, enqueue, tx } = await fixture();
  vi.spyOn(BashMonitorStore.prototype, 'reconcilableForJob').mockResolvedValue(
    watch,
  );
  const confirm = vi.spyOn(BashMonitorStore.prototype, 'confirmLaunch');

  await expect(service.confirm(job)).resolves.toEqual(watch);
  expect(confirm).not.toHaveBeenCalled();
  expect(enqueue.mock.calls).toEqual([
    [
      BASH_MONITOR_QUEUE,
      pointer,
      { tx, startAfter: at, singletonKey: `watch:observe:${at.getTime()}` },
    ],
  ]);
});

it('confirms only the original admitted reservation and preserves its identity', async () => {
  const { service, enqueue } = await fixture();
  const find = vi.spyOn(BashMonitorStore.prototype, 'find');
  const confirm = vi.spyOn(BashMonitorStore.prototype, 'confirmLaunch');
  const starting = vi.spyOn(BashMonitorStore.prototype, 'reconcilableForJob');

  find.mockResolvedValueOnce({ ...watch, jobId: 'other-job' });
  await expect(service.confirm(job, watch.id)).resolves.toBeUndefined();
  expect(confirm).not.toHaveBeenCalled();
  expect(enqueue).not.toHaveBeenCalled();
  starting.mockResolvedValueOnce({ ...watch, observeAt: null });
  confirm.mockResolvedValueOnce(watch);
  await expect(service.confirm(job)).resolves.toEqual(watch);
  expect(confirm).toHaveBeenCalledWith(job, watch.id);
  expect(enqueue).toHaveBeenCalledTimes(2);
  find
    .mockResolvedValueOnce(watch)
    .mockResolvedValueOnce({ ...watch, state: 'expired' });
  confirm.mockResolvedValueOnce(undefined);
  await expect(service.confirm(job, watch.id)).resolves.toMatchObject({
    state: 'expired',
  });
  expect(enqueue).toHaveBeenCalledTimes(2);
});
