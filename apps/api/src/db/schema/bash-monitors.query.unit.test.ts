import path from 'node:path';
import { readFile } from 'node:fs/promises';

import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from '@testcontainers/postgresql';
import { eq, sql } from 'drizzle-orm';
import { create } from '@bufbuild/protobuf';
import { createClient, createRouterTransport } from '@connectrpc/connect';
import { JobSchema, JobService, JobState } from '@workspace/machine-protocol';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres, { type Sql } from 'postgres';

import {
  debitMonitorWake,
  nextMonitorWakeAt,
} from '../../runs/job-notices/monitor-wake-allowance';
import { ChatsRepository } from '../../chats/chats-repository';
import { attachBashMonitor } from '../../jobs/bash-registry/bash-monitor-admission';
import { localMachineConnector } from '../../testing/local-machine';
import { compileToolPermissionMap } from '../../tools/permissions';
import { type ToolContext } from '../../tools/types';
import { migrateDatabase } from '../migrate';
import { bindOwnerRunner, type Db } from '../tenant-db.service';
import {
  BashMonitorStore,
  eligibleMonitorBatches,
} from '../../jobs/bash-registry/bash-monitor-store';
import type { MonitorSource } from '../../runs/monitor-source';
import { asDouble } from '../../testing/support';
import { MonitorRegistry } from '../../runs/monitor-registry';
import { MonitorRunService } from '../../runs/monitor-run.service';
import { MonitorStore } from '../../runs/monitor-store';
import { BashMonitorSource } from '../../jobs/bash-registry/bash-monitor-source';
import {
  bashMonitorEnd,
  endBashMonitors,
} from '../../jobs/bash-registry/bash-monitor-end';
import { ChatJobsRepository } from '../../jobs/chat-jobs.repository';
import { newChatJob } from '../../testing/chat-job-rows';
import { TenantDbService } from '../tenant-db.service';
import { bashMonitorCursors, monitors, monitorWakes } from './monitors';
import {
  type BashMonitorSeed,
  insertBashMonitors,
  selectBashMonitors,
  updateBashMonitors,
} from '../../testing/bash-monitor-rows';
import { users } from './auth';
import { chats } from './chats';
import type { Monitor } from './monitors';
import { chatDeliveries } from './chat-deliveries';
import { BashMonitorObserver } from '../../jobs/bash-monitor-observer.service';
import { BUILT_IN_DEFAULTS } from '../../instance-config/stead-config-defaults';

async function readSqlFixture(stagedName: string, sourcePath: string) {
  const stagedDirectory = process.env.STEAD_STRYKER_SQL_FIXTURE_DIR;

  if (stagedDirectory)
    return readFile(path.resolve(stagedDirectory, stagedName), 'utf8');

  return readFile(
    path.resolve(process.cwd(), 'src/db/schema', sourcePath),
    'utf8',
  );
}

let container: StartedPostgreSqlContainer;
let client: Sql;
let tenantDb: TenantDbService;

beforeAll(async () => {
  container = await new PostgreSqlContainer(
    'pgvector/pgvector:pg17@sha256:cf134a767f474095eeba57e0117be8e568e011a63f33fbf252f14c9b760f8e6f',
  ).start();

  const containerUri = container.getConnectionUri();
  const clusterAdmin = postgres(containerUri, { max: 1 });

  try {
    await clusterAdmin.unsafe(
      `CREATE ROLE app LOGIN PASSWORD 'app' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE`,
    );
    await clusterAdmin.unsafe(
      `CREATE ROLE app_rls WITH NOLOGIN NOSUPERUSER BYPASSRLS NOCREATEDB NOCREATEROLE`,
    );
    await clusterAdmin.unsafe(`CREATE DATABASE stead_test OWNER app`);
  } finally {
    await clusterAdmin.end();
  }

  const databaseUri = new URL(containerUri);
  databaseUri.pathname = '/stead_test';
  const superuser = postgres(databaseUri.href, { max: 1 });

  try {
    await superuser.unsafe(
      await readSqlFixture(
        '03-vector-extension.sql',
        '../../../../../docker/postgres/initdb/03-vector-extension.sql',
      ),
    );
    await superuser.unsafe(`ALTER SCHEMA public OWNER TO app`);
  } finally {
    await superuser.end();
  }

  const appUrl = new URL(databaseUri.href);
  appUrl.username = 'app';
  appUrl.password = 'app';

  const migrator = postgres(appUrl.href, { max: 1 });

  try {
    await migrateDatabase(
      migrator,
      path.resolve(process.cwd(), 'src/db/migrations'),
    );
  } finally {
    await migrator.end();
  }

  const ownerFixup = postgres(databaseUri.href, { max: 1 });

  try {
    await ownerFixup.unsafe(
      await readSqlFixture(
        'rls-function-owner.sql',
        '../../../../../docker/postgres/rls-function-owner.sql',
      ),
    );
  } finally {
    await ownerFixup.end();
  }

  client = postgres(appUrl.href, { max: 4 });
  tenantDb = new TenantDbService(drizzle({ client }));
}, 300_000);

afterAll(async () => {
  try {
    await client?.end();
  } finally {
    await container?.stop();
  }
});

async function createOwner(): Promise<string> {
  const id = crypto.randomUUID();

  await tenantDb.runAs(id, (tx) => tx.insert(users).values({ id }));

  return id;
}

async function fixture() {
  const ownerUserId = await createOwner();
  const otherOwner = await createOwner();

  return tenantDb.runAs(ownerUserId, async (tx) => {
    const chats = new ChatsRepository(tx);
    const chat = await chats.create({ ownerUserId, title: 'Source' });
    const otherChat = await chats.create({ ownerUserId, title: 'Other' });

    const job = await new ChatJobsRepository(tx).insert(
      newChatJob({ chatId: chat.id, ownerUserId, seq: 1 }),
    );

    const monitor = {
      id: crypto.randomUUID(),
      ownerUserId,
      chatId: chat.id,
      jobId: job.id,
      state: 'active' as const,
      expiresAt: new Date(Date.now() + 60_000),
      stdoutObserved: 24,
      stdoutReported: 4,
      batchId: crypto.randomUUID(),
      eligibleAt: new Date(),
    };

    return { monitor, job, otherOwner, otherChat };
  });
}

function readyObservation(owner: string, id: string) {
  return tenantDb.runAs(owner, async (tx) => {
    await updateBashMonitors(
      tx,
      { id },
      { observeAt: new Date(Date.now() - 1000) },
    );

    const [row] = await selectBashMonitors(tx, [id]);

    return row;
  });
}

describe('Bash monitor persistence', () => {
  it('keeps the replacement newest if the database clock moves backward', async () => {
    const { job } = await fixture();
    await tenantDb.runAs(job.ownerUserId, async (tx) => {
      const store = new BashMonitorStore(tx);
      const first = await store.reserve(job);

      if (first.state !== 'armed') throw new Error('test reservation failed');
      await store.stop(first.monitor, 'stopped');
      await updateBashMonitors(
        tx,
        { id: first.monitor.id },
        { createdAt: new Date(Date.now() + 60_000) },
      );
      const second = await store.reserve(job);

      if (second.state !== 'armed') throw new Error('test rearm failed');
      await expect(store.prepareAttach(job)).resolves.toMatchObject({
        state: 'armed',
        monitor: { id: second.monitor.id },
      });
      await store.stop(second.monitor, 'stopped');
      await expect(store.list(job)).resolves.toMatchObject([
        { id: second.monitor.id },
      ]);
    });
  });
  it('shares one durable per-Chat minute and rolling 30 minute allowance', async () => {
    const { job, otherChat } = await fixture();
    const initial = new Date('2026-07-12T10:00:00Z');
    const minute = 60_000;

    for (let index = 0; index < 10; index += 1) {
      const at = new Date(initial.getTime() + index * minute);
      await tenantDb.runAs(job.ownerUserId, async (tx) => {
        await new ChatsRepository(tx).lock(job.chatId, job.ownerUserId);
        expect(await nextMonitorWakeAt(tx, job, at)).toEqual(at);
        await debitMonitorWake(tx, job, at);
        expect(await nextMonitorWakeAt(tx, job, at)).toEqual(
          new Date(initial.getTime() + (index === 9 ? 30 : index + 1) * minute),
        );
      });
    }

    await tenantDb.runAs(job.ownerUserId, async (tx) => {
      const other = { chatId: otherChat.id, ownerUserId: job.ownerUserId };
      expect(await nextMonitorWakeAt(tx, other, initial)).toEqual(initial);
      const afterWindow = new Date(initial.getTime() + 30 * minute);
      expect(await nextMonitorWakeAt(tx, job, afterWindow)).toEqual(
        afterWindow,
      );
    });
  });

  it('does not expose durable wake records to a different tenant or the unscoped table owner', async () => {
    const { job, otherOwner } = await fixture();
    const db = drizzle({ client });
    const scope = eq(monitorWakes.chatId, job.chatId);

    await tenantDb.runAs(job.ownerUserId, (tx) =>
      debitMonitorWake(tx, job, new Date()),
    );
    await expect(db.select().from(monitorWakes).where(scope)).resolves.toEqual(
      [],
    );
    await expect(
      db.delete(monitorWakes).where(scope).returning(),
    ).resolves.toEqual([]);
    await tenantDb.runAs(otherOwner, async (tx) => {
      expect(await tx.select().from(monitorWakes).where(scope)).toEqual([]);
      expect(await tx.delete(monitorWakes).where(scope).returning()).toEqual(
        [],
      );
    });
    await expect(
      tenantDb.runAs(job.ownerUserId, (tx) =>
        tx.select().from(monitorWakes).where(scope),
      ),
    ).resolves.toHaveLength(1);
  });

  it('schedules a one-second watch and makes its captured output eligible before expiry', async () => {
    const { job } = await fixture();

    const baseline = {
      ...job,
      previousId: null,
      stdout: 0,
      stderr: 0,
      stdoutTruncated: false,
      stderrTruncated: false,
    };

    await tenantDb.runAs(job.ownerUserId, async (tx) => {
      const store = new BashMonitorStore(tx);
      const attached = await store.attach(job, baseline, 1);

      if (attached.state !== 'armed')
        throw new Error('test monitor was not armed');

      const { monitor: row } = attached;
      expect(row.observeAt?.getTime()).toBeLessThan(row.expiresAt.getTime());

      await updateBashMonitors(tx, { id: row.id }, { observeAt: new Date(0) });

      const [due] = await selectBashMonitors(tx, [row.id]);

      const observation = await store.record(due, { ...baseline, stdout: 10 });

      expect(observation?.createdBatch).toBe(true);
      expect(observation?.row.eligibleAt?.getTime()).toBeLessThan(
        row.expiresAt.getTime(),
      );
    });
  });

  it('refuses another Chat or a denied stream before opening a Machine session, even in bypass', async () => {
    const { job, otherChat } = await fixture();
    const machines = localMachineConnector();

    const connect = vi
      .spyOn(machines, 'jobsClient')
      .mockRejectedValue(new Error('unexpected Machine access'));

    const context: ToolContext = {
      ownerDb: bindOwnerRunner(tenantDb, job.ownerUserId),
      userId: job.ownerUserId,
      chatId: job.chatId,
      artifactReadable: true,
      machines,
      configuredCredentials: [],
      permissionMode: 'bypass',
      permissionPolicy: compileToolPermissionMap(
        {
          monitor: { allow: true },
          read: {
            allow: true,
            reject: [{ field: 'path', literal: 'job://bash-1/stderr' }],
          },
        },
        'monitor-denies-stderr',
      ),
    };

    await expect(
      attachBashMonitor(
        { ...context, chatId: otherChat.id },
        { path: 'job://bash-1' },
      ),
    ).resolves.toEqual({ state: 'not_found' });
    await expect(
      attachBashMonitor(context, { path: 'job://bash-1' }),
    ).resolves.toEqual({ state: 'permission_denied' });
    await expect(
      attachBashMonitor(context, { path: 'job://bash-1/stderr' }),
    ).resolves.toEqual({ state: 'invalid_path' });
    expect(connect).not.toHaveBeenCalled();
  });

  it.each([
    'ready',
    'renewed then expired',
    'settled',
    'cancelled during sample',
    'cancelled during schedule',
  ] as const)(
    'fences read-only attachment when the source is %s',
    async (scenario) => {
      const { job } = await fixture();
      const db = bindOwnerRunner(tenantDb, job.ownerUserId);
      const machines = localMachineConnector();

      const run = <T>(work: (store: BashMonitorStore) => Promise<T>) =>
        db.run((tx) => work(new BashMonitorStore(tx)));

      const abort = new AbortController();

      const getJob = vi.fn(async () => {
        if (scenario === 'cancelled during sample') abort.abort();

        if (scenario === 'settled')
          await db.run((tx) =>
            new ChatJobsRepository(tx).settle(
              job.chatId,
              job.ownerUserId,
              job.id,
              { state: 'succeeded', result: { exitCode: 0 } },
            ),
          );

        if (scenario === 'renewed then expired') {
          const newer = await run((store) => store.reserve(job));

          if (newer.state !== 'armed')
            throw new Error('test rearm did not reserve');
          await db.run((tx) =>
            updateBashMonitors(
              tx,
              { id: newer.monitor.id },
              { expiresAt: new Date(0) },
            ),
          );
        }

        return {
          job: create(JobSchema, {
            id: job.daemonJobId,
            owner: job.ownerUserId,
            state: JobState.RUNNING,
            stdout: { bytes: 11n },
            stderr: { bytes: 7n },
          }),
        };
      });

      const client = createClient(
        JobService,
        createRouterTransport((router) => {
          router.service(JobService, { getJob });
        }),
      );

      const callOptions = vi.fn(() => ({}));

      vi.spyOn(machines, 'jobsClient').mockResolvedValue({
        client,
        instanceId: job.daemonInstanceId,
        ended: new Promise(() => {}),
        callOptions,
      });

      const context: ToolContext = {
        ownerDb: db,
        abortSignal: abort.signal,
        userId: job.ownerUserId,
        chatId: job.chatId,
        artifactReadable: true,
        machines,
        configuredCredentials: [],
        permissionMode: 'read-only',
        permissionPolicy: compileToolPermissionMap(
          { monitor: { allow: true }, read: { allow: true } },
          'monitor-baseline-race',
        ),
      };

      const schedule = vi.fn(() => {
        if (scenario === 'cancelled during schedule') abort.abort();

        return Promise.resolve();
      });

      const attachment = attachBashMonitor(
        context,
        { path: 'job://bash-1', durationSeconds: 30 },
        schedule,
      );

      if (
        scenario === 'cancelled during sample' ||
        scenario === 'cancelled during schedule'
      ) {
        await expect(attachment).rejects.toMatchObject({ name: 'AbortError' });
        expect(callOptions).toHaveBeenCalledWith({ signal: abort.signal });
        expect(await run((store) => store.list(job))).toEqual([]);

        if (scenario === 'cancelled during sample')
          expect(schedule).not.toHaveBeenCalled();

        return;
      }

      const result = await attachment;
      expect(getJob).toHaveBeenCalledOnce();

      if (scenario === 'ready') {
        expect(result).toMatchObject({
          state: 'armed',
          source: 'job://bash-1',
          monitor: { stdoutBaseline: 11, stderrBaseline: 7, batchId: null },
        });
        expect(schedule).toHaveBeenCalledOnce();
      } else {
        expect(result).toEqual({
          state: scenario === 'settled' ? 'job_settled' : 'source_changed',
        });
        expect(schedule).not.toHaveBeenCalled();
      }
    },
  );

  it('preserves accepted positions across a smaller sample, reconnect, and capture truncation', async () => {
    const { job } = await fixture();
    const db = bindOwnerRunner(tenantDb, job.ownerUserId);

    const run = <T>(work: (store: BashMonitorStore) => Promise<T>) =>
      db.run((tx) => work(new BashMonitorStore(tx)));

    const start = {
      ...job,
      previousId: null,
      stdout: 64,
      stderr: 0,
      stdoutTruncated: false,
      stderrTruncated: false,
    };

    const attached = await run((store) => store.attach(job, start, 30));

    if (attached.state !== 'armed')
      throw new Error('test baseline did not arm');

    const sample = async (position: typeof start) => {
      const due = await readyObservation(job.ownerUserId, attached.monitor.id);

      return (await run((store) => store.record(due, position)))?.row;
    };

    await expect(sample({ ...start, stdout: 63 })).resolves.toMatchObject({
      state: 'stale',
      stdoutObserved: 64,
      stdoutReported: 64,
      batchId: null,
    });

    const capped = await sample({
      ...start,
      stdout: 128,
      stdoutTruncated: true,
    });

    expect(capped).toMatchObject({
      state: 'active',
      stdoutObserved: 128,
      stdoutReported: 64,
      stdoutTruncated: true,
    });
    expect(capped?.batchId).toBeTruthy();
    expect(
      await sample({ ...start, stdout: 128, stdoutTruncated: true }),
    ).toMatchObject({
      stdoutObserved: 128,
      batchId: capped?.batchId,
      eligibleAt: capped?.eligibleAt,
    });
  });

  it('rolls back the cursor and pending summary if their enqueue fails', async () => {
    const { job } = await fixture();
    const ownerDb = bindOwnerRunner(tenantDb, job.ownerUserId);

    const reserved = await ownerDb.run((tx) =>
      new BashMonitorStore(tx).reserve(job),
    );

    if (reserved.state !== 'armed')
      throw new Error('test watch was not reserved');

    const activated = await ownerDb.run((tx) =>
      new BashMonitorStore(tx).confirmLaunch(job, reserved.monitor.id),
    );

    if (!activated) throw new Error('test watch was not confirmed');
    const due = await readyObservation(job.ownerUserId, activated.id);
    const machines = localMachineConnector();

    const client = createClient(
      JobService,
      createRouterTransport((router) => {
        router.service(JobService, {
          getJob: () => ({
            job: create(JobSchema, {
              id: job.daemonJobId,
              owner: job.ownerUserId,
              state: JobState.RUNNING,
              stdout: { bytes: 42n },
              stderr: { bytes: 0n },
            }),
          }),
        });
      }),
    );

    vi.spyOn(machines, 'jobsClient').mockResolvedValue({
      client,
      instanceId: job.daemonInstanceId,
      ended: new Promise(() => {}),
      callOptions: () => ({}),
    });

    const enqueue = vi
      .fn<() => Promise<string | null>>()
      .mockResolvedValueOnce('next-observation')
      .mockRejectedValueOnce(new Error('delivery enqueue failed'))
      .mockResolvedValue('durable');

    const observer = new BashMonitorObserver({ enqueue }, tenantDb, machines, {
      config: BUILT_IN_DEFAULTS,
    });

    vi.spyOn(observer, 'context').mockReturnValue({
      ownerDb,
      configuredCredentials: [],
      chatId: job.chatId,
      userId: job.ownerUserId,
      artifactReadable: true,
      permissionPolicy: compileToolPermissionMap(
        { monitor: { allow: true }, read: { allow: true } },
        'monitor-transaction',
      ),
    });

    const pointer = {
      chatId: due.chatId,
      ownerUserId: due.ownerUserId,
      id: due.id,
      kind: 'observe' as const,
      due: due.observeAt?.getTime() ?? 0,
    };

    const readState = () =>
      ownerDb.run(async (tx) => ({
        watch: await new BashMonitorStore(tx).find(due),
        deliveries: await tx
          .select()
          .from(chatDeliveries)
          .where(eq(chatDeliveries.chatId, due.chatId)),
      }));

    await expect(observer.observe(pointer)).rejects.toThrow(
      'delivery enqueue failed',
    );
    expect(await readState()).toEqual({ watch: due, deliveries: [] });
    await observer.observe(pointer);
    const applied = await readState();
    expect(applied.watch?.stdoutObserved).toBe(42);
    expect(applied.deliveries).toMatchObject([
      {
        id: applied.watch?.batchId,
        senderRef: due.id,
        state: 'pending',
        parts: [],
      },
    ]);
    await observer.observe(pointer);
    expect(await readState()).toEqual(applied);
    expect(enqueue).toHaveBeenCalledTimes(4);
  });

  it.each(['stopped', 'expired'] as const)(
    'cannot advance a sample after the original watch is %s',
    async (state) => {
      const { job } = await fixture();
      const ownerDb = bindOwnerRunner(tenantDb, job.ownerUserId);

      const baseline = {
        ...job,
        previousId: null,
        stdout: 4,
        stderr: 0,
        stdoutTruncated: false,
        stderrTruncated: false,
      };

      const attached = await ownerDb.run((tx) =>
        new BashMonitorStore(tx).attach(job, baseline, 30),
      );

      if (attached.state !== 'armed')
        throw new Error('test watch was not armed');
      const old = await readyObservation(job.ownerUserId, attached.monitor.id);

      if (state === 'stopped')
        await ownerDb.run((tx) =>
          new BashMonitorStore(tx).stop(old, 'stopped'),
        );
      else
        await ownerDb.run((tx) =>
          updateBashMonitors(tx, { id: old.id }, { expiresAt: new Date(0) }),
        );
      await expect(
        ownerDb.run((tx) =>
          new BashMonitorStore(tx).record(old, { ...baseline, stdout: 20 }),
        ),
      ).resolves.toBeUndefined();
      await expect(
        ownerDb.run((tx) => new BashMonitorStore(tx).find(old)),
      ).resolves.toMatchObject({
        state,
        stdoutObserved: 4,
        batchId: null,
        observeAt: null,
      });
    },
  );

  it('keeps the original baseline and deadline on duplicate attach and accrues one durable batch', async () => {
    const { job } = await fixture();

    const run = <T>(fn: (store: BashMonitorStore) => Promise<T>) =>
      tenantDb.runAs(job.ownerUserId, (tx) => fn(new BashMonitorStore(tx)));

    const baseline = {
      ...job,
      previousId: null,
      stdout: 4,
      stderr: 0,
      stdoutTruncated: false,
      stderrTruncated: false,
    };

    const armed = await run((store) => store.attach(job, baseline, 1800));

    expect(armed.state).toBe('armed');

    if (armed.state !== 'armed') throw new Error('test monitor was not armed');

    await expect(
      run((store) => store.attach(job, { ...baseline, stdout: 12 }, 60)),
    ).resolves.toEqual(armed);
    const first = await readyObservation(job.ownerUserId, armed.monitor.id);

    const observation = await run((store) =>
      store.record(first, { ...baseline, stdout: 24 }),
    );

    expect(observation?.createdBatch).toBe(true);
    const accepted = observation?.row;

    expect(accepted).toMatchObject({
      stdoutBaseline: 4,
      stdoutReported: 4,
      stdoutObserved: 24,
    });

    if (accepted?.batchId == null || accepted.eligibleAt === null)
      throw new Error('test batch was not stored');

    const before = new Date(accepted.eligibleAt.getTime() - 1);

    await expect(
      tenantDb.runAs(job.ownerUserId, (tx) =>
        eligibleMonitorBatches(tx, job, before),
      ),
    ).resolves.toEqual([]);
    await expect(
      tenantDb.runAs(job.ownerUserId, (tx) =>
        eligibleMonitorBatches(tx, job, accepted.eligibleAt ?? before),
      ),
    ).resolves.toMatchObject([{ id: first.id, batchId: accepted.batchId }]);

    await expect(
      run((store) => store.record(first, { ...baseline, stdout: 90 })),
    ).resolves.toBeUndefined();
    const second = await readyObservation(job.ownerUserId, armed.monitor.id);

    const extended = await run((store) =>
      store.record(second, { ...baseline, stdout: 32, stderr: 4 }),
    );

    expect(extended).toMatchObject({
      createdBatch: false,
      row: {
        stdoutObserved: 32,
        stderrObserved: 4,
        eligibleAt: accepted.eligibleAt,
        batchId: accepted.batchId,
      },
    });

    const inFlight = await readyObservation(job.ownerUserId, armed.monitor.id);

    const successor = await run((store) =>
      store.advanceBatch(accepted, { stdout: 24, stderr: 0 }),
    );

    if (!successor?.batchId) throw new Error('test successor was not stored');

    expect(successor.batchId).not.toBe(accepted.batchId);
    expect(successor.eligibleAt).toEqual(accepted.eligibleAt);
    await expect(
      run((store) =>
        store.record(inFlight, { ...baseline, stdout: 32, stderr: 4 }),
      ),
    ).resolves.toMatchObject({
      createdBatch: false,
      row: { batchId: successor.batchId },
    });
    const successorId = successor.batchId;

    await expect(
      tenantDb.runAs(job.ownerUserId, async (tx) => {
        const withdrawn = await new MonitorStore(tx, endBashMonitors).withdraw(
          second,
          successorId,
        );

        if (withdrawn) await new BashMonitorStore(tx).skipReported(second.id);

        return withdrawn !== undefined;
      }),
    ).resolves.toBe(true);
    await expect(run((store) => store.find(second))).resolves.toMatchObject({
      batchId: null,
      eligibleAt: null,
      stdoutReported: 32,
      stderrReported: 4,
    });
  });

  it('does not confirm an expired reservation or let its stop ID affect a replacement', async () => {
    const { job, otherChat } = await fixture();

    const run = <T>(fn: (store: BashMonitorStore) => Promise<T>) =>
      tenantDb.runAs(job.ownerUserId, (tx) => fn(new BashMonitorStore(tx)));

    const reserved = await run((store) => store.reserve(job));

    expect(reserved).toMatchObject({
      state: 'armed',
      monitor: {
        state: 'starting',
        stdoutBaseline: 0,
        stderrBaseline: 0,
        observeAt: null,
      },
    });

    if (reserved.state !== 'armed')
      throw new Error('test launch was not reserved');

    const old = reserved.monitor;

    await expect(
      run((store) => store.stop({ ...old, chatId: otherChat.id }, 'stopped')),
    ).resolves.toBe(false);
    await tenantDb.runAs(job.ownerUserId, (tx) =>
      updateBashMonitors(tx, { id: old.id }, { expiresAt: new Date(0) }),
    );
    await expect(
      run((store) => store.confirmLaunch(job, old.id)),
    ).resolves.toBeUndefined();
    await expect(run((store) => store.find(old))).resolves.toMatchObject({
      state: 'expired',
      batchId: null,
      observeAt: null,
    });

    const newer = await run((store) => store.reserve(job));

    if (newer.state !== 'armed')
      throw new Error('test replacement was not reserved');
    expect(newer.monitor.id).not.toBe(old.id);
    await expect(run((store) => store.stop(old, 'stopped'))).resolves.toBe(
      false,
    );
    await expect(
      run((store) => store.confirmLaunch(job, old.id)),
    ).resolves.toBeUndefined();
    await expect(
      run((store) => store.confirmLaunch(job, newer.monitor.id)),
    ).resolves.toMatchObject({
      id: newer.monitor.id,
      state: 'active',
      stdoutReported: 0,
    });
  });
  it('hides monitor and cursor rows from the table owner without a tenant and from another tenant', async () => {
    const { monitor, otherOwner, otherChat } = await fixture();
    const { ownerUserId, id } = monitor;
    const db = drizzle({ client });

    await tenantDb.runAs(ownerUserId, (tx) => insertBashMonitors(tx, monitor));

    expect(await db.select().from(monitors).where(eq(monitors.id, id))).toEqual(
      [],
    );
    expect(
      await db
        .select()
        .from(bashMonitorCursors)
        .where(eq(bashMonitorCursors.monitorId, id)),
    ).toEqual([]);
    await expect(
      tenantDb.runAs(otherOwner, (tx) =>
        tx
          .update(monitors)
          .set({ state: 'stopped' })
          .where(eq(monitors.id, id))
          .returning(),
      ),
    ).resolves.toEqual([]);
    await expect(
      tenantDb.runAs(otherOwner, (tx) =>
        tx
          .update(bashMonitorCursors)
          .set({ stdoutReported: 0 })
          .where(eq(bashMonitorCursors.monitorId, id))
          .returning(),
      ),
    ).resolves.toEqual([]);
    await expect(
      tenantDb.runAs(otherOwner, (tx) =>
        insertBashMonitors(tx, { ...monitor, id: crypto.randomUUID() }),
      ),
    ).rejects.toMatchObject({ cause: { code: '42501' } });
    await expect(
      tenantDb.runAs(otherOwner, async (tx) => {
        const scope = { chatId: monitor.chatId, ownerUserId: otherOwner };

        return {
          listed: await new MonitorRegistry([]).list(tx, scope),
          stopped: await new MonitorRegistry([]).stop(tx, scope, id),
          stoppedElsewhere: await new MonitorRegistry([]).stop(
            tx,
            { chatId: otherChat.id, ownerUserId: otherOwner },
            id,
          ),
        };
      }),
    ).resolves.toEqual({ listed: [], stopped: false, stoppedElsewhere: false });
    await expect(
      tenantDb.runAs(ownerUserId, (tx) => selectBashMonitors(tx, [id])),
    ).resolves.toMatchObject([
      {
        id,
        state: 'active',
        batchId: monitor.batchId,
        stdoutObserved: 24,
        stdoutReported: 4,
      },
    ]);
  });

  it('calls the source end hook once for a stop, an expiry, and an archive', async () => {
    const { job } = await fixture();
    const end = vi.fn<MonitorSource['end']>().mockResolvedValue();

    const registry = new MonitorRegistry([
      asDouble<MonitorSource>({ kind: 'bash', end }),
    ]);

    const scope = { chatId: job.chatId, ownerUserId: job.ownerUserId };

    const arm = () =>
      tenantDb.runAs(job.ownerUserId, async (tx) => {
        const armed = await new BashMonitorStore(tx).reserve(job);

        if (armed.state !== 'armed') throw new Error(armed.state);

        return armed.monitor;
      });

    const stopped = await arm();
    await tenantDb.runAs(job.ownerUserId, (tx) =>
      registry.stop(tx, scope, stopped.id),
    );
    expect(end).toHaveBeenLastCalledWith(expect.anything(), [
      { id: stopped.id, sourceKind: 'bash', chatId: job.chatId },
    ]);

    const expired = await arm();
    await tenantDb.runAs(job.ownerUserId, async (tx) => {
      await updateBashMonitors(
        tx,
        { id: expired.id },
        { expiresAt: new Date(0) },
      );
      await registry.expireDue(tx, scope);
    });
    expect(end).toHaveBeenLastCalledWith(expect.anything(), [
      { id: expired.id, sourceKind: 'bash', chatId: job.chatId },
    ]);

    const archived = await arm();
    await tenantDb.runAs(job.ownerUserId, (tx) => registry.archive(tx, scope));
    expect(end).toHaveBeenLastCalledWith(expect.anything(), [
      { id: archived.id, sourceKind: 'bash', chatId: job.chatId },
    ]);
    expect(end).toHaveBeenCalledTimes(3);
  });

  describe('the Bash end hook, outside the registry', () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    async function armed() {
      const { job } = await fixture();

      const monitor = await tenantDb.runAs(job.ownerUserId, async (tx) => {
        const reserved = await new BashMonitorStore(tx).reserve(job);

        if (reserved.state !== 'armed') throw new Error(reserved.state);

        return reserved.monitor;
      });

      return {
        job,
        monitor,
        run: <T>(work: (tx: Db) => Promise<T>) =>
          tenantDb.runAs(job.ownerUserId, work),
      };
    }

    const endedOnce = (
      hook: { mock: { calls: Array<Array<unknown>> } },
      id: string,
      chatId: string,
    ) => {
      expect(hook.mock.calls.map(([, ended]) => ended)).toEqual([
        [{ id, sourceKind: 'bash', chatId }],
      ]);
    };

    it('fires once when a record finds the monitor expired', async () => {
      const { job, monitor, run } = await armed();

      await run((tx) =>
        updateBashMonitors(tx, { id: monitor.id }, { expiresAt: new Date(0) }),
      );

      const hook = vi.spyOn(bashMonitorEnd, 'end');

      await expect(
        run((tx) => new BashMonitorStore(tx).record(monitor, undefined)),
      ).resolves.toBeUndefined();
      endedOnce(hook, monitor.id, job.chatId);
    });

    it('fires once when arming a replacement expires the old monitor', async () => {
      const { job, monitor, run } = await armed();

      await run((tx) =>
        updateBashMonitors(tx, { id: monitor.id }, { expiresAt: new Date(0) }),
      );

      const hook = vi.spyOn(bashMonitorEnd, 'end');

      await run((tx) => new BashMonitorStore(tx).reserve(job));
      endedOnce(hook, monitor.id, job.chatId);
    });

    it('fires once when an inspection denies the monitor', async () => {
      const { job, monitor, run } = await armed();
      const hook = vi.spyOn(bashMonitorEnd, 'end');

      const source = new BashMonitorSource(
        asDouble<ConstructorParameters<typeof BashMonitorSource>[0]>({
          allowsSource: () => false,
        }),
      );

      await expect(
        run((tx) =>
          source.inspect(
            tx,
            [asDouble<Monitor>({ ...monitor, chatId: job.chatId })],
            new Date(),
            null,
          ),
        ),
      ).resolves.toEqual([{ id: monitor.id, state: 'denied' }]);
      endedOnce(hook, monitor.id, job.chatId);
    });

    it('fires once when the job settles', async () => {
      const { job, monitor, run } = await armed();
      const hook = vi.spyOn(bashMonitorEnd, 'end');

      await run((tx) => new BashMonitorStore(tx).settleSource(job));
      endedOnce(hook, monitor.id, job.chatId);
    });

    it('fires once when a sample finds the job settled', async () => {
      const { job, monitor, run } = await armed();

      const sampled = await run(async (tx) => {
        await updateBashMonitors(
          tx,
          { id: monitor.id },
          { state: 'active', observeAt: new Date(Date.now() - 1000) },
        );

        const [row] = await selectBashMonitors(tx, [monitor.id]);

        return row;
      });

      const hook = vi.spyOn(bashMonitorEnd, 'end');

      await run((tx) => new BashMonitorStore(tx).record(sampled, 'settled'));
      endedOnce(hook, monitor.id, job.chatId);
    });

    it('fires once when the Chat is archived under the lock', async () => {
      const { job, monitor, run } = await armed();

      await run((tx) =>
        tx
          .update(chats)
          .set({ archivedAt: new Date() })
          .where(eq(chats.id, job.chatId)),
      );

      const hook = vi.spyOn(bashMonitorEnd, 'end');

      await expect(
        run((tx) => new BashMonitorStore(tx).prepareAttach(job)),
      ).resolves.toEqual({ state: 'not_found' });
      endedOnce(hook, monitor.id, job.chatId);
    });

    it('fires once when its running job is deleted', async () => {
      const { job, monitor, run } = await armed();
      const hook = vi.spyOn(bashMonitorEnd, 'end');

      await run((tx) =>
        new ChatJobsRepository(tx).deleteRunning(
          job.chatId,
          job.ownerUserId,
          job.id,
        ),
      );
      endedOnce(hook, monitor.id, job.chatId);
    });
  });

  it('counts monitors of every source toward the Chat cap of eight', async () => {
    const { job, monitor } = await fixture();

    const refused = await tenantDb.runAs(job.ownerUserId, async (tx) => {
      for (let index = 0; index < 7; index += 1)
        await tx.insert(monitors).values({
          chatId: job.chatId,
          ownerUserId: job.ownerUserId,
          sourceKind: 'bash',
          source: `other://${index}`,
          sourceKey: `other-${index}`,
          state: 'active',
          expiresAt: monitor.expiresAt,
        });
      // A kind outside the closed type, so a Bash-only count would admit this.
      await tx.execute(sql`
        insert into monitors
          (chat_id, owner_user_id, source_kind, source, source_key, state, expires_at)
        values
          (${job.chatId}, ${job.ownerUserId}, 'other', 'other://7', 'other-7',
           'active', ${monitor.expiresAt})
      `);

      return new BashMonitorStore(tx).reserve(job);
    });

    expect(refused).toEqual({ state: 'limit' });
  });

  it('refuses another Chat or a nonexistent job even with the correct tenant identity', async () => {
    const { monitor, otherChat } = await fixture();

    for (const target of [
      { chatId: otherChat.id, jobId: monitor.jobId },
      { chatId: monitor.chatId, jobId: crypto.randomUUID() },
    ]) {
      await expect(
        tenantDb.runAs(monitor.ownerUserId, (tx) =>
          insertBashMonitors(tx, { ...monitor, ...target }),
        ),
      ).rejects.toMatchObject({
        cause: {
          code: '23503',
          constraint_name: 'bash_monitor_cursors_job_chat_owner_fk',
        },
      });
    }
  });

  it('counts an unconfirmed start as active and permits a new ID only after the old watch ends', async () => {
    const { monitor } = await fixture();
    const { ownerUserId, id } = monitor;
    const later = { ...monitor, id: crypto.randomUUID() };

    await tenantDb.runAs(ownerUserId, (tx) =>
      insertBashMonitors(tx, {
        ...monitor,
        state: 'starting',
        batchId: null,
        eligibleAt: null,
        stdoutObserved: 0,
        stdoutReported: 0,
      }),
    );
    await expect(
      tenantDb.runAs(ownerUserId, (tx) => insertBashMonitors(tx, later)),
    ).rejects.toMatchObject({
      cause: {
        code: '23505',
        constraint_name: 'monitors_one_active_source_idx',
      },
    });
    await tenantDb.runAs(ownerUserId, async (tx) => {
      await updateBashMonitors(tx, { id }, { state: 'expired' });

      const [replacement] = await insertBashMonitors(tx, later);

      expect(replacement).toMatchObject({ id: later.id, state: 'active' });
    });
  });
});

describe('Bash monitor lifecycle behaviour', () => {
  async function seeded(change: Partial<BashMonitorSeed> = {}) {
    const { job } = await fixture();
    const past = new Date(Date.now() - 1000);

    const [row] = await tenantDb.runAs(job.ownerUserId, (tx) =>
      insertBashMonitors(tx, {
        chatId: job.chatId,
        ownerUserId: job.ownerUserId,
        jobId: job.id,
        state: 'active',
        expiresAt: new Date(Date.now() + 600_000),
        observeAt: past,
        stdoutObserved: 10,
        stderrObserved: 10,
        ...change,
      }),
    );

    const run = <T>(work: (store: BashMonitorStore, tx: Db) => Promise<T>) =>
      tenantDb.runAs(job.ownerUserId, (tx) =>
        work(new BashMonitorStore(tx), tx),
      );

    return { job, row, run };
  }

  const position = (stdout: number, stderr: number) => ({
    stdout,
    stderr,
    stdoutTruncated: false,
    stderrTruncated: false,
  });

  describe('retiring monitors', () => {
    it('withdraws only the pending monitor deliveries of the retired monitors', async () => {
      const { job, row, run } = await seeded();
      const base = { chatId: job.chatId, ownerUserId: job.ownerUserId };

      const ids = {
        pending: crypto.randomUUID(),
        sent: crypto.randomUUID(),
        foreign: crypto.randomUUID(),
        elsewhere: crypto.randomUUID(),
      };

      await run((_store, tx) =>
        tx.insert(chatDeliveries).values([
          {
            ...base,
            id: ids.pending,
            producer: 'monitor',
            senderRef: row.id,
            mode: 'notice',
            settings: null,
            parts: [],
          },
          {
            ...base,
            id: ids.sent,
            producer: 'monitor',
            senderRef: row.id,
            mode: 'notice',
            state: 'withdrawn',
            updatedAt: new Date(0),
            settings: null,
            parts: [],
          },
          {
            ...base,
            id: ids.foreign,
            producer: 'job',
            senderRef: row.id,
            mode: 'notice',
            settings: { selector: 'model', permissionMode: 'default' },
            parts: [],
          },
          {
            ...base,
            id: ids.elsewhere,
            producer: 'monitor',
            senderRef: crypto.randomUUID(),
            mode: 'notice',
            settings: null,
            parts: [],
          },
        ]),
      );

      await expect(run((store) => store.stop(row, 'stopped'))).resolves.toBe(
        true,
      );

      const rows = await run(async (_store, tx) =>
        Object.fromEntries(
          (await tx.select().from(chatDeliveries)).map((delivery) => [
            delivery.id,
            delivery,
          ]),
        ),
      );

      expect(rows[ids.pending]?.state).toBe('withdrawn');
      expect(rows[ids.pending]?.updatedAt.getTime()).toBeGreaterThan(0);
      expect(rows[ids.sent]?.updatedAt.getTime()).toBe(0);
      expect(rows[ids.foreign]?.state).toBe('pending');
      expect(rows[ids.elsewhere]?.state).toBe('pending');
      expect(await run((store) => store.find(row))).toMatchObject({
        state: 'stopped',
        observeAt: null,
        batchId: null,
        eligibleAt: null,
      });
    });

    it('expires only the monitors that are due, and stops the rest on archive', async () => {
      const { job, row, run } = await seeded();

      await run((store) => store.expireDue(job));
      expect(await run((store) => store.find(row))).toMatchObject({
        state: 'active',
      });
      await run((store) => store.archive(job));
      expect(await run((store) => store.find(row))).toMatchObject({
        state: 'stopped',
      });

      const due = await seeded({ expiresAt: new Date(Date.now() - 1000) });

      await due.run((store) => store.expireDue(due.job));
      expect(await due.run((store) => store.find(due.row))).toMatchObject({
        state: 'expired',
      });
    });

    it('does nothing for a Chat that does not exist', async () => {
      const { job, row, run } = await seeded();
      const missing = { ...job, chatId: crypto.randomUUID() };

      await expect(
        run((store) => store.expireDue(missing)),
      ).resolves.toBeUndefined();
      await expect(
        run((store) => store.settleSource(missing)),
      ).resolves.toBeUndefined();
      await expect(
        run((store) => store.confirmLaunch(missing, row.id)),
      ).resolves.toBeUndefined();
      await expect(
        run((store) =>
          store.record({ ...row, chatId: missing.chatId }, undefined),
        ),
      ).resolves.toBeUndefined();
      await expect(run((store) => store.reserve(missing))).resolves.toEqual({
        state: 'not_found',
      });
      await expect(
        run((_store, tx) =>
          new MonitorStore(tx, endBashMonitors).withdraw(
            { ...row, chatId: missing.chatId },
            'batch',
          ),
        ),
      ).resolves.toBeUndefined();
    });
  });

  describe('selecting eligible batches', () => {
    it('narrows to one monitor, and to the ready ones unless unready are included', async () => {
      const { job, row, run } = await seeded({
        eligibleAt: new Date(Date.now() - 1000),
        batchId: crypto.randomUUID(),
      });

      const extra = (seq: number, eligibleAt: Date) =>
        run(async (_store, tx) => {
          const other = await new ChatJobsRepository(tx).insert(
            newChatJob({
              chatId: job.chatId,
              ownerUserId: job.ownerUserId,
              seq,
            }),
          );

          const [monitor] = await insertBashMonitors(tx, {
            chatId: job.chatId,
            ownerUserId: job.ownerUserId,
            jobId: other.id,
            state: 'active',
            expiresAt: new Date(Date.now() + 600_000),
            eligibleAt,
            batchId: crypto.randomUUID(),
          });

          return monitor;
        });

      const other = await extra(2, new Date(Date.now() - 500));
      const future = await extra(3, new Date(Date.now() + 60_000));
      const now = new Date();

      const ids = (rows: ReadonlyArray<{ id: string }>) =>
        rows.map(({ id }) => id);

      await expect(
        run(async (store) => ids(await store.eligible(job, now))),
      ).resolves.toEqual([row.id, other.id]);
      await expect(
        run(async (store) =>
          ids(await store.eligible(job, now, { monitorId: other.id })),
        ),
      ).resolves.toEqual([other.id]);
      await expect(
        run(async (store) =>
          ids(await store.eligible(job, now, { includeUnready: true })),
        ),
      ).resolves.toEqual([row.id, other.id, future.id]);
    });
  });

  describe('checking a step boundary', () => {
    function boundary({ job }: Awaited<ReturnType<typeof seeded>>) {
      const observer = new BashMonitorObserver(
        { enqueue: vi.fn() },
        tenantDb,
        localMachineConnector(),
        { config: BUILT_IN_DEFAULTS },
      );

      vi.spyOn(observer, 'allowsSource').mockReturnValue(true);

      const service = new MonitorRunService(
        tenantDb,
        new MonitorRegistry([new BashMonitorSource(observer)]),
        asDouble<ConstructorParameters<typeof MonitorRunService>[2]>({}),
      );

      const scope = { chatId: job.chatId, ownerUserId: job.ownerUserId };

      return {
        scope,
        /** Fails, rather than waits, when the check needs a held Chat lock. */
        hasEligible: (owner = job.ownerUserId) =>
          tenantDb.runAs(owner, async (tx) => {
            await tx.execute(sql`set local lock_timeout = '250ms'`);

            return service.hasEligible(tx, { ...scope, ownerUserId: owner });
          }),
        prepare: () =>
          service.prepare({
            chatId: job.chatId,
            userId: job.ownerUserId,
            runId: crypto.randomUUID(),
            userMessage: { id: crypto.randomUUID() },
          }),
      };
    }

    it.each(['stopped', 'expired', 'denied'] as const)(
      'takes no Chat lock when the only monitor is %s, and sees one attached meanwhile at the next boundary',
      async (state) => {
        const watch = await seeded({ state });
        const { scope, hasEligible, prepare } = boundary(watch);

        await watch.run(async (_store, tx) => {
          await new ChatsRepository(tx).lock(scope.chatId, scope.ownerUserId);

          const batchId = crypto.randomUUID();
          const eligibleAt = new Date(Date.now() - 1000);

          const [attached] = await insertBashMonitors(tx, {
            ...scope,
            jobId: watch.job.id,
            state: 'active',
            expiresAt: new Date(Date.now() + 600_000),
            batchId,
            eligibleAt,
          });

          await tx.insert(chatDeliveries).values({
            ...scope,
            id: batchId,
            producer: 'monitor',
            senderRef: attached.id,
            mode: 'notice',
            parts: [],
            settings: null,
          });

          await expect(hasEligible()).resolves.toBe(false);
          await expect(prepare()).resolves.toEqual([]);
        });

        await expect(hasEligible()).resolves.toBe(true);
      },
    );

    it.each(['starting', 'active', 'stale', 'settled'] as const)(
      'still retires a %s monitor past its deadline',
      async (state) => {
        const watch = await seeded({ state, expiresAt: new Date(0) });
        const { hasEligible } = boundary(watch);

        await expect(hasEligible()).resolves.toBe(false);
        expect(await watch.run((store) => store.find(watch.row))).toMatchObject(
          { state: 'expired', observeAt: null },
        );
      },
    );

    it('finds no monitor of another owner', async () => {
      const watch = await seeded({ expiresAt: new Date(0) });
      const { hasEligible } = boundary(watch);

      await expect(hasEligible(await createOwner())).resolves.toBe(false);
      expect(await watch.run((store) => store.find(watch.row))).toEqual(
        watch.row,
      );
    });
  });

  describe('recording an observation', () => {
    it('opens a batch on first growth, with the window cut at the deadline', async () => {
      const { run, row } = await seeded();
      const before = Date.now();
      const grown = await run((store) => store.record(row, position(12, 10)));

      expect(grown).toMatchObject({
        createdBatch: true,
        row: { state: 'active', stdoutObserved: 12, stderrObserved: 10 },
      });
      expect(grown?.row.batchId).not.toBeNull();
      expect(grown?.row.eligibleAt?.getTime()).toBeGreaterThanOrEqual(
        before + 4000,
      );
      expect(grown?.row.eligibleAt?.getTime()).toBeLessThan(before + 20_000);
    });

    it('opens a batch on stderr growth alone', async () => {
      const { run, row } = await seeded();

      await expect(
        run((store) => store.record(row, position(10, 11))),
      ).resolves.toMatchObject({ createdBatch: true });
    });

    it('makes a batch eligible at once when the monitor expires inside the window', async () => {
      const { run, row } = await seeded({
        expiresAt: new Date(Date.now() + 2000),
      });

      const grown = await run((store) => store.record(row, position(11, 10)));
      const eligible = grown?.row.eligibleAt?.getTime() ?? Infinity;

      expect(eligible).toBeLessThan(Date.now() + 1000);
      expect(grown?.row.batchId).not.toBeNull();
    });

    it('keeps the batch it already has and reports no new one', async () => {
      const { run, row } = await seeded({
        batchId: crypto.randomUUID(),
        eligibleAt: new Date(Date.now() + 1000),
      });

      const grown = await run((store) => store.record(row, position(30, 10)));

      expect(grown).toMatchObject({
        createdBatch: false,
        row: { batchId: row.batchId },
      });
    });

    it('goes stale when the sample is missing or smaller than what was observed', async () => {
      const missing = await seeded();
      const smallerOut = await seeded();
      const smallerErr = await seeded();
      const same = await seeded();

      await expect(
        missing.run((store) => store.record(missing.row, undefined)),
      ).resolves.toMatchObject({ row: { state: 'stale' } });
      await expect(
        smallerOut.run((store) =>
          store.record(smallerOut.row, position(9, 10)),
        ),
      ).resolves.toMatchObject({ row: { state: 'stale' } });
      await expect(
        smallerErr.run((store) =>
          store.record(smallerErr.row, position(10, 9)),
        ),
      ).resolves.toMatchObject({ row: { state: 'stale' } });
      await expect(
        same.run((store) => store.record(same.row, position(10, 10))),
      ).resolves.toMatchObject({
        createdBatch: false,
        row: { state: 'active', batchId: null },
      });
    });

    it('settles the monitor when the job is no longer running', async () => {
      const { run, row, job } = await seeded();

      await run((_store, tx) =>
        new ChatJobsRepository(tx).requestStop(
          job.chatId,
          job.ownerUserId,
          job.id,
          'owner',
        ),
      );
      await run((_store, tx) =>
        tx.execute(
          sql`update chat_jobs set state = 'failed' where id = ${job.id}::uuid`,
        ),
      );

      await expect(
        run((store) => store.record(row, position(50, 10))),
      ).resolves.toMatchObject({ row: { state: 'settled', observeAt: null } });
    });

    it('ignores a stale sample', async () => {
      const notDue = await seeded({ observeAt: new Date(Date.now() + 60_000) });
      const none = await seeded({ observeAt: null });
      const stopped = await seeded({ state: 'stopped' });
      const moved = await seeded();
      const expired = await seeded({ expiresAt: new Date(Date.now() - 1000) });
      const exact = await seeded();

      await expect(
        notDue.run((store) => store.record(notDue.row, position(11, 10))),
      ).resolves.toBeUndefined();
      await expect(
        none.run((store) => store.record(none.row, position(11, 10))),
      ).resolves.toBeUndefined();
      await expect(
        stopped.run((store) => store.record(stopped.row, position(11, 10))),
      ).resolves.toBeUndefined();
      await expect(
        expired.run((store) => store.record(expired.row, position(11, 10))),
      ).resolves.toBeUndefined();
      await moved.run((_store, tx) =>
        updateBashMonitors(
          tx,
          { id: moved.row.id },
          { observeAt: new Date(Date.now() - 500) },
        ),
      );
      await expect(
        moved.run((store) => store.record(moved.row, position(11, 10))),
      ).resolves.toBeUndefined();
      await expect(
        exact.run((store) => store.record(exact.row, position(11, 10))),
      ).resolves.toMatchObject({ createdBatch: true });
    });
  });

  describe('advancing a batch', () => {
    it('refuses a monitor with no batch', async () => {
      const { run, row } = await seeded();

      await expect(
        run((store) => store.advanceBatch(row, { stdout: 10, stderr: 10 })),
      ).rejects.toThrow('without a pending batch');
    });

    it('does nothing when the batch was replaced', async () => {
      const { run, row } = await seeded({
        batchId: crypto.randomUUID(),
        eligibleAt: new Date(Date.now() + 1000),
      });

      await expect(
        run((store) =>
          store.advanceBatch(
            { ...row, batchId: crypto.randomUUID() },
            { stdout: 10, stderr: 10 },
          ),
        ),
      ).resolves.toBeUndefined();
    });

    it('clears the batch when nothing grew past it, and starts a new one when stdout or stderr did', async () => {
      const eligibleAt = new Date(Date.now() + 1000);
      const quiet = await seeded({ batchId: crypto.randomUUID(), eligibleAt });
      const out = await seeded({ batchId: crypto.randomUUID(), eligibleAt });
      const err = await seeded({ batchId: crypto.randomUUID(), eligibleAt });

      await expect(
        quiet.run((store) =>
          store.advanceBatch(quiet.row, { stdout: 10, stderr: 10 }),
        ),
      ).resolves.toBeUndefined();
      expect(await quiet.run((store) => store.find(quiet.row))).toMatchObject({
        batchId: null,
        eligibleAt: null,
      });

      for (const [watch, grown] of [
        [out, { stdout: 15, stderr: 10 }],
        [err, { stdout: 10, stderr: 15 }],
      ] as const) {
        await watch.run((_store, tx) =>
          updateBashMonitors(
            tx,
            { id: watch.row.id },
            {
              stdoutObserved: grown.stdout,
              stderrObserved: grown.stderr,
            },
          ),
        );

        const advanced = await watch.run((store) =>
          store.advanceBatch(watch.row, { stdout: 10, stderr: 10 }),
        );

        expect(advanced?.batchId).not.toBeNull();
        expect(advanced?.batchId).not.toBe(watch.row.batchId);
        expect(advanced?.eligibleAt?.getTime()).toBe(eligibleAt.getTime());
      }
    });
  });

  describe('finding monitors to reconcile', () => {
    it('finds a starting monitor and an overdue unexpired one, and no other', async () => {
      const starting = await seeded({ state: 'starting', observeAt: null });

      const overdue = await seeded({
        observeAt: new Date(Date.now() - 60_000),
      });

      const recent = await seeded({ observeAt: new Date(Date.now() - 5000) });

      const lapsed = await seeded({
        observeAt: new Date(Date.now() - 60_000),
        expiresAt: new Date(Date.now() - 1000),
      });

      const stopped = await seeded({
        state: 'stopped',
        observeAt: new Date(Date.now() - 60_000),
      });

      const found = (watch: typeof starting) =>
        watch.run((store) => store.reconcilableForJob(watch.job));

      expect(await found(starting)).toMatchObject({ id: starting.row.id });
      expect(await found(overdue)).toMatchObject({ id: overdue.row.id });
      expect(await found(recent)).toBeUndefined();
      expect(await found(lapsed)).toBeUndefined();
      expect(await found(stopped)).toBeUndefined();
    });
  });

  describe('arming a monitor', () => {
    it('reuses a live monitor of the job and schedules the first look from the deadline', async () => {
      const { job, run } = await seeded({ state: 'stopped' });

      const armed = await run((store) => store.reserve(job));

      if (armed.state !== 'armed') throw new Error(armed.state);
      await expect(run((store) => store.reserve(job))).resolves.toMatchObject({
        state: 'armed',
        monitor: { id: armed.monitor.id },
      });
      expect(armed.monitor).toMatchObject({
        state: 'starting',
        source: 'job://bash-1',
      });
    });

    it('looks again after half a second per second of lifetime, up to the usual interval', async () => {
      const short = await seeded({ state: 'stopped' });
      const long = await seeded({ state: 'stopped' });

      const baseline = {
        ...position(0, 0),
        daemonInstanceId: short.job.daemonInstanceId,
        daemonJobId: short.job.daemonJobId,
        previousId: short.row.id,
      };

      const first = await short.run((store) =>
        store.attach(short.job, baseline, 2),
      );

      const second = await long.run((store) =>
        store.attach(
          long.job,
          {
            ...baseline,
            daemonInstanceId: long.job.daemonInstanceId,
            daemonJobId: long.job.daemonJobId,
            previousId: long.row.id,
          },
          600,
        ),
      );

      if (first.state !== 'armed' || second.state !== 'armed')
        throw new Error(`${first.state} ${second.state}`);

      const gap = (monitor: typeof first.monitor) =>
        (monitor.observeAt?.getTime() ?? 0) -
        (monitor.observedAt?.getTime() ?? 0);

      expect(gap(first.monitor)).toBe(1000);
      expect(gap(second.monitor)).toBe(2000);
    });

    it('refuses a baseline of another daemon job or of a replaced monitor, and an unknown job', async () => {
      const { job, row, run } = await seeded({ state: 'stopped' });

      const baseline = {
        ...position(0, 0),
        daemonInstanceId: job.daemonInstanceId,
        daemonJobId: job.daemonJobId,
        previousId: row.id,
      };

      await expect(
        run((store) =>
          store.attach(job, { ...baseline, daemonInstanceId: 'other' }, 60),
        ),
      ).resolves.toEqual({ state: 'not_found' });
      await expect(
        run((store) =>
          store.attach(job, { ...baseline, daemonJobId: 'other' }, 60),
        ),
      ).resolves.toEqual({ state: 'not_found' });
      await expect(
        run((store) =>
          store.attach(job, { ...baseline, previousId: null }, 60),
        ),
      ).resolves.toEqual({ state: 'source_changed' });
      await expect(
        run((store) => store.attach(job, baseline, 60)),
      ).resolves.toMatchObject({ state: 'armed' });
      await expect(
        run((store) => store.reserve({ ...job, id: crypto.randomUUID() })),
      ).resolves.toEqual({ state: 'not_found' });
    });
  });

  describe('inspecting monitors', () => {
    const sourceOf = (allowed: boolean) =>
      new BashMonitorSource(
        asDouble<ConstructorParameters<typeof BashMonitorSource>[0]>({
          allowsSource: () => allowed,
        }),
      );

    it('describes an allowed monitor with its job, deadline and delay', async () => {
      const ready = await seeded();

      const waiting = await seeded({
        eligibleAt: new Date(Date.now() + 60_000),
        batchId: crypto.randomUUID(),
      });

      const due = await seeded({
        eligibleAt: new Date(Date.now() - 1000),
        batchId: crypto.randomUUID(),
      });

      const inspect = (
        watch: typeof ready,
        delay: 'awaiting_quota' | null = null,
      ) =>
        watch.run((_store, tx) =>
          sourceOf(true).inspect(tx, [watch.row], new Date(), delay),
        );

      await expect(inspect(ready, 'awaiting_quota')).resolves.toEqual([
        expect.objectContaining({
          id: ready.row.id,
          sourceKind: 'bash',
          state: 'active',
          jobId: ready.job.id,
          source: 'job://bash-1',
          delayReason: null,
        }),
      ]);
      await expect(inspect(waiting, 'awaiting_quota')).resolves.toEqual([
        expect.objectContaining({ delayReason: 'batch_window' }),
      ]);
      await expect(inspect(due, 'awaiting_quota')).resolves.toEqual([
        expect.objectContaining({ delayReason: 'awaiting_quota' }),
      ]);
    });

    it('denies and retires a monitor the policy no longer allows, once', async () => {
      const watch = await seeded();

      await expect(
        watch.run((_store, tx) =>
          sourceOf(false).inspect(tx, [watch.row], new Date(), null),
        ),
      ).resolves.toEqual([{ id: watch.row.id, state: 'denied' }]);
      expect(await watch.run((store) => store.find(watch.row))).toMatchObject({
        state: 'denied',
      });
    });

    it('reports an already denied monitor without retiring it again', async () => {
      const watch = await seeded({ state: 'denied' });
      const before = await watch.run((store) => store.find(watch.row));

      await expect(
        watch.run((_store, tx) =>
          sourceOf(true).inspect(tx, [watch.row], new Date(), null),
        ),
      ).resolves.toEqual([{ id: watch.row.id, state: 'denied' }]);
      expect(await watch.run((store) => store.find(watch.row))).toEqual(before);
    });

    it('skips a monitor whose job is gone', async () => {
      const watch = await seeded();

      await watch.run((_store, tx) =>
        tx.execute(
          sql`update chat_jobs set delivery = 'foreground' where id = ${watch.job.id}::uuid`,
        ),
      );
      await expect(
        watch.run((_store, tx) =>
          sourceOf(true).inspect(tx, [watch.row], new Date(), null),
        ),
      ).resolves.toEqual([]);
    });
  });

  describe('retiring a job', () => {
    it('keeps the monitor rows of a job that was not deleted', async () => {
      const { job, row, run } = await seeded();

      await run((_store, tx) =>
        tx.execute(
          sql`update chat_jobs set state = 'failed' where id = ${job.id}::uuid`,
        ),
      );
      await run((_store, tx) =>
        new ChatJobsRepository(tx).deleteRunning(
          job.chatId,
          job.ownerUserId,
          job.id,
        ),
      );
      expect(await run((store) => store.find(row))).toMatchObject({
        id: row.id,
      });
    });
  });
});
