/**
 * The `job-stop` receiver against real Postgres with RLS: one stop opens one
 * row transaction under the pointer's owner, whatever the number of Machines
 * and jobs, and a pointer naming the wrong owner stops nothing.
 */

import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres, { type Sql } from 'postgres';

import { ChatsRepository } from '../chats/chats-repository';
import { users, type ChatJob } from '../db/schema';
import { TenantDbService } from '../db/tenant-db.service';
import { newChatJob } from '../testing/chat-job-rows';
import { BashJobRegistry } from './bash-job-registry';
import { ChatJobsRepository } from './chat-jobs.repository';

if (!process.env['TEST_DATABASE_URL']) {
  throw new Error(
    'bash-job-stop.integration.test.ts requires TEST_DATABASE_URL; run it with `pnpm --filter api test:integration`.',
  );
}

const MACHINES = ['m1', 'm2', 'm3'];
let client: Sql;
let tenantDb: TenantDbService;
const owners: Array<string> = [];

beforeAll(() => {
  client = postgres(process.env['TEST_DATABASE_URL'] ?? '', { max: 3 });
  tenantDb = new TenantDbService(drizzle({ client }));
});

afterAll(async () => {
  for (const owner of owners)
    await tenantDb.runAs(owner, (tx) =>
      tx.delete(users).where(eq(users.id, owner)),
    );

  await client.end();
});

async function createOwner(): Promise<string> {
  const id = crypto.randomUUID();

  owners.push(id);
  await tenantDb.runAs(id, (tx) => tx.insert(users).values({ id }));

  return id;
}

/** An owner with one Chat holding one running job per Machine. */
async function fixture() {
  const owner = await createOwner();

  const { chatId, jobs } = await tenantDb.runAs(owner, async (tx) => {
    const chat = await new ChatsRepository(tx).create({
      ownerUserId: owner,
      title: 'Jobs',
    });

    const repository = new ChatJobsRepository(tx);

    const rows: Array<ChatJob> = [];

    for (const [index, machineName] of MACHINES.entries())
      rows.push(
        await repository.insert(
          newChatJob({
            chatId: chat.id,
            ownerUserId: owner,
            seq: index + 1,
            machineName,
          }),
        ),
      );

    return { chatId: chat.id, jobs: rows };
  });

  return { owner, chatId, jobs };
}

function makeRegistry() {
  const cancelJob = vi.fn(() => Promise.resolve({}));
  const getJob = vi.fn(() => Promise.resolve({}));
  const listJobs = vi.fn(() => Promise.resolve({ jobs: [] }));
  const machinesOpened: Array<string> = [];

  const connector = {
    names: () => MACHINES,
    jobsClient: (name: string) => {
      machinesOpened.push(name);

      return Promise.resolve({
        client: { cancelJob, getJob, listJobs },
        callOptions: () => ({}),
        instanceId: 'instance',
      });
    },
  };

  const runAs = vi.spyOn(tenantDb, 'runAs');

  const registry = new BashJobRegistry(
    tenantDb,
    // SAFETY: stop reads only `jobsClient`.
    // eslint-disable-next-line typescript/no-unsafe-type-assertion
    connector as never,
    // SAFETY: stop does not read the configuration.
    // eslint-disable-next-line typescript/no-unsafe-type-assertion
    {} as never,
    // SAFETY: stop does not use the run stage.
    // eslint-disable-next-line typescript/no-unsafe-type-assertion
    {} as never,
  );

  return { registry, cancelJob, getJob, listJobs, machinesOpened, runAs };
}

const stopRequestOf = (owner: string, chatId: string, jobId: string) =>
  tenantDb.runAs(owner, (tx) =>
    new ChatJobsRepository(tx).findBinding(chatId, owner, jobId),
  );

afterEach(() => vi.restoreAllMocks());

function jobNotFound() {
  return Promise.reject(new Error('JOB_NOT_FOUND'));
}

describe('job-stop receiver', () => {
  it('opens one row transaction for a stop, however many Machines and jobs exist', async () => {
    const { owner, chatId, jobs } = await fixture();
    const target = jobs[1];

    await tenantDb.runAs(owner, (tx) =>
      new ChatJobsRepository(tx).requestStop(chatId, owner, target.id, 'owner'),
    );

    const { registry, cancelJob, listJobs, machinesOpened, runAs } =
      makeRegistry();

    await registry.recheckJob({
      chatId,
      jobId: target.id,
      ownerUserId: owner,
    });

    expect(runAs).toHaveBeenCalledTimes(1);
    expect(runAs).toHaveBeenCalledWith(owner, expect.any(Function));
    expect(listJobs).not.toHaveBeenCalled();
    expect(machinesOpened).toEqual([target.machineName]);
    expect(cancelJob).toHaveBeenCalledTimes(1);
    expect(cancelJob).toHaveBeenCalledWith(
      expect.objectContaining({ jobId: target.daemonJobId, owner }),
      expect.anything(),
    );
  });

  it('commits the stop itself when its publisher did not', async () => {
    const { owner, chatId, jobs } = await fixture();
    const target = jobs[0];
    const { registry, cancelJob, runAs } = makeRegistry();

    await registry.recheckJob({
      chatId,
      jobId: target.id,
      ownerUserId: owner,
    });

    expect(runAs).toHaveBeenCalledTimes(2);
    expect(cancelJob).toHaveBeenCalledTimes(1);

    const row = await stopRequestOf(owner, chatId, target.id);

    expect(row?.stopRequestedBy).toBe('worker');
  });

  it('stops nothing when the pointer names another owner than the job owner', async () => {
    const { owner, chatId, jobs } = await fixture();
    const target = jobs[0];
    const intruder = await createOwner();
    const { registry, cancelJob, machinesOpened, runAs } = makeRegistry();

    await registry.recheckJob({
      chatId,
      jobId: target.id,
      ownerUserId: intruder,
    });

    expect(runAs).toHaveBeenCalledTimes(1);
    expect(runAs).toHaveBeenCalledWith(intruder, expect.any(Function));
    expect(machinesOpened).toEqual([]);
    expect(cancelJob).not.toHaveBeenCalled();

    const row = await stopRequestOf(owner, chatId, target.id);

    expect(row?.stopRequestedAt).toBeNull();
  });

  it('sends no cancel for a job whose daemon job is not created yet', async () => {
    const { owner, chatId, jobs } = await fixture();
    const target = jobs[0];

    await tenantDb.runAs(owner, (tx) =>
      new ChatJobsRepository(tx).requestStop(chatId, owner, target.id, 'owner'),
    );

    const { registry, cancelJob, getJob } = makeRegistry();

    getJob.mockImplementation(jobNotFound);

    const pointer = { chatId, jobId: target.id, ownerUserId: owner };

    await registry.recheckJob(pointer);
    await registry.recheckJob(target);

    expect(cancelJob).not.toHaveBeenCalled();

    // The stop request stays durable, and Watch delivers it once the job
    // exists: the next stop for the created job is the first cancel sent.
    getJob.mockImplementation(() => Promise.resolve({}));
    await registry.recheckJob(pointer);

    expect(cancelJob).toHaveBeenCalledTimes(1);
    const row = await stopRequestOf(owner, chatId, target.id);

    expect(row?.stopRequestedAt).not.toBeNull();
  });
});
