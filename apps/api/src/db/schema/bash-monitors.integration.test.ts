import { eq } from 'drizzle-orm';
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
import { bindOwnerRunner } from '../tenant-db.service';
import {
  BashMonitorStore,
  eligibleMonitorBatches,
} from '../../jobs/bash-monitor-store';
import { ChatJobsRepository } from '../../jobs/chat-jobs.repository';
import { newChatJob } from '../../testing/chat-job-rows';
import { TenantDbService } from '../tenant-db.service';
import { bashMonitors } from './bash-monitors';
import { users } from './auth';

const databaseUrl = process.env['TEST_DATABASE_URL'];

if (databaseUrl === undefined)
  throw new Error('Run this suite with pnpm --filter api test:integration.');

let client: Sql;
let tenantDb: TenantDbService;
const owners: Array<string> = [];

beforeAll(() => {
  client = postgres(databaseUrl, { max: 3 });
  tenantDb = new TenantDbService(drizzle({ client }));
});

afterAll(async () => {
  for (const id of owners) {
    await tenantDb.runAs(id, (tx) => tx.delete(users).where(eq(users.id, id)));
  }

  await client.end();
});

async function createOwner(): Promise<string> {
  const id = crypto.randomUUID();

  await tenantDb.runAs(id, (tx) => tx.insert(users).values({ id }));
  owners.push(id);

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
    const [row] = await tx
      .update(bashMonitors)
      .set({ observeAt: new Date(Date.now() - 1000) })
      .where(eq(bashMonitors.id, id))
      .returning();

    return row;
  });
}

describe('Bash monitor persistence', () => {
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

    const accepted = await run((store) =>
      store.record(first, { ...baseline, stdout: 24 }),
    );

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
      stdoutObserved: 32,
      stderrObserved: 4,
      eligibleAt: accepted.eligibleAt,
      batchId: accepted.batchId,
    });
    await expect(
      run((store) => store.withdraw(second, accepted.batchId ?? '')),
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
      tx
        .update(bashMonitors)
        .set({ expiresAt: new Date(0) })
        .where(eq(bashMonitors.id, old.id)),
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
  it('hides monitor and pending positions from the table owner without a tenant and from another tenant', async () => {
    const { monitor, otherOwner } = await fixture();
    const { ownerUserId, id } = monitor;
    const db = drizzle({ client });

    await tenantDb.runAs(ownerUserId, (tx) =>
      tx.insert(bashMonitors).values(monitor),
    );

    expect(
      await db.select().from(bashMonitors).where(eq(bashMonitors.id, id)),
    ).toEqual([]);
    await expect(
      tenantDb.runAs(otherOwner, (tx) =>
        tx
          .update(bashMonitors)
          .set({ state: 'stopped' })
          .where(eq(bashMonitors.id, id))
          .returning(),
      ),
    ).resolves.toEqual([]);
    await expect(
      tenantDb.runAs(otherOwner, (tx) =>
        tx.insert(bashMonitors).values({ ...monitor, id: crypto.randomUUID() }),
      ),
    ).rejects.toMatchObject({ cause: { code: '42501' } });
    await expect(
      tenantDb.runAs(ownerUserId, (tx) =>
        tx.select().from(bashMonitors).where(eq(bashMonitors.id, id)),
      ),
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

  it('refuses another Chat or a nonexistent job even with the correct tenant identity', async () => {
    const { monitor, otherChat } = await fixture();

    for (const target of [
      { chatId: otherChat.id, jobId: monitor.jobId },
      { chatId: monitor.chatId, jobId: crypto.randomUUID() },
    ]) {
      await expect(
        tenantDb.runAs(monitor.ownerUserId, (tx) =>
          tx.insert(bashMonitors).values({ ...monitor, ...target }),
        ),
      ).rejects.toMatchObject({
        cause: {
          code: '23503',
          constraint_name: 'bash_monitors_job_chat_owner_fk',
        },
      });
    }
  });

  it('counts an unconfirmed start as active and permits a new ID only after the old watch ends', async () => {
    const { monitor } = await fixture();
    const { ownerUserId, id } = monitor;
    const later = { ...monitor, id: crypto.randomUUID() };

    await tenantDb.runAs(ownerUserId, (tx) =>
      tx.insert(bashMonitors).values({
        ...monitor,
        state: 'starting',
        batchId: null,
        eligibleAt: null,
        stdoutObserved: 0,
        stdoutReported: 0,
      }),
    );
    await expect(
      tenantDb.runAs(ownerUserId, (tx) =>
        tx.insert(bashMonitors).values(later),
      ),
    ).rejects.toMatchObject({
      cause: {
        code: '23505',
        constraint_name: 'bash_monitors_one_active_source_idx',
      },
    });
    await tenantDb.runAs(ownerUserId, async (tx) => {
      await tx
        .update(bashMonitors)
        .set({ state: 'expired' })
        .where(eq(bashMonitors.id, id));

      const [replacement] = await tx
        .insert(bashMonitors)
        .values(later)
        .returning();

      expect(replacement).toMatchObject({ id: later.id, state: 'active' });
    });
  });
});
