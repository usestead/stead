/**
 * Jobs across a restart of the real Machine daemon (durable-machine-jobs): the
 * worker's own watch reconnects, and the row settles with what the supervisor
 * of the job recorded.
 */

import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';

import { chatDeliveries, chatJobs, type ChatJob } from '../db/schema';
import {
  answer,
  call,
  useSegmentsFixture,
} from '../testing/run-segments.test-fixture';
import { stopLocalDaemon } from '../testing/local-daemon';
import { waitFor } from '../testing/support';
import { readJob } from './reading/job-reader';

if (!process.env['TEST_DATABASE_URL'])
  throw new Error(
    'bash-job-daemon-restart.integration.test.ts requires TEST_DATABASE_URL; run it with `pnpm --filter api test:integration`.',
  );

vi.setConfig({ testTimeout: 90_000 });

describe('a job across a daemon restart', () => {
  const fx = useSegmentsFixture('daemon-restart', {
    localMachine: 'daemon-restart-host',
    allowedTools: ['bash', 'read'],
  });

  const file = (name: string) => join(fx.directory, name);

  /** A command that reports its supervisor and runs until the test ends it. */
  const heldCommand = (name: string) =>
    `echo $PPID > ${name}.pid; echo before; for i in $(seq 600); do [ -e ${name}.go ] && break; sleep 0.05; done; echo after`;

  async function startJob(name: string, background: boolean) {
    const run = await fx.startRun([
      call(`${name}-call`, 'bash', {
        command: heldCommand(name),
        cwd: fx.directory,
        ...(background && { async: true }),
      }),
      answer('started'),
    ]);

    const supervisor = await waitFor(
      () => {
        const text = existsSync(file(`${name}.pid`))
          ? readFileSync(file(`${name}.pid`), 'utf8').trim()
          : '';

        return Promise.resolve(text === '' ? undefined : Number(text));
      },
      20_000,
      'the command to start',
    );

    return { run, supervisor };
  }

  const jobOf = async (chatId: string): Promise<ChatJob> => {
    const [job] = await fx.db((tx) =>
      tx.select().from(chatJobs).where(eq(chatJobs.chatId, chatId)),
    );

    return job;
  };

  const settled = (chatId: string) =>
    waitFor(
      async () => {
        const job = await jobOf(chatId);

        return job.state === 'running' ? undefined : job;
      },
      40_000,
      'the job to settle',
    );

  /** Waits until the worker's watch has started the next daemon. */
  async function restartDaemon(whileDown?: () => void) {
    const { stateDir } = fx.daemon;
    const lock = join(stateDir, 'daemon.lock');
    const previous = readFileSync(lock, 'utf8');
    stopLocalDaemon(stateDir);
    whileDown?.();
    await waitFor(
      () => {
        const current = readFileSync(lock, 'utf8');

        return Promise.resolve(
          (current !== previous && current !== '') || undefined,
        );
      },
      40_000,
      'the next daemon',
    );
  }

  it('keeps a running job, and gives its real result and one notice', async () => {
    const { run } = await startJob('kept', true);
    await fx.terminal(run.runId);
    await restartDaemon();
    expect((await jobOf(run.chatId)).state).toBe('running');

    writeFileSync(file('kept.go'), '');
    const job = await settled(run.chatId);
    expect(job).toMatchObject({ state: 'succeeded', result: { exitCode: 0 } });

    const notices = await fx.db((tx) =>
      tx
        .select()
        .from(chatDeliveries)
        .where(eq(chatDeliveries.senderRef, job.id)),
    );

    expect(notices).toHaveLength(1);
  });

  it('backgrounds a foreground command, and later gives its real result', async () => {
    const { run } = await startJob('moved', false);
    await restartDaemon();
    await fx.terminal(run.runId);
    expect(await jobOf(run.chatId)).toMatchObject({
      state: 'running',
      delivery: 'background',
    });

    writeFileSync(file('moved.go'), '');
    expect(await settled(run.chatId)).toMatchObject({
      state: 'succeeded',
      result: { exitCode: 0 },
    });
  });

  it('says that the reason is unknown when only the supervisor was killed', async () => {
    const { run, supervisor } = await startJob('orphaned', true);
    await fx.terminal(run.runId);
    process.kill(supervisor, 'SIGKILL');
    const job = await settled(run.chatId);
    writeFileSync(file('orphaned.go'), '');

    expect(job).toMatchObject({
      state: 'lost',
      result: { outcomeUnknown: true, cause: 'unspecified' },
    });

    const record = await fx.db((tx) =>
      readJob(
        {
          userId: fx.userId,
          chatId: run.chatId,
          configuredCredentials: [],
          ownerDb: { run: (operation) => operation(tx) },
        },
        'read',
        'job://bash-1',
      ),
    );

    expect(JSON.stringify(record)).toContain(
      'the job ended without a result, for an unknown reason',
    );
  });

  it('names the restart for a job that never had a supervisor', async () => {
    const { run, supervisor } = await startJob('older', true);
    await fx.terminal(run.runId);
    const { daemonJobId } = await jobOf(run.chatId);
    await restartDaemon(() => {
      process.kill(supervisor, 'SIGKILL');
      // An older daemon wrote no lock.
      rmSync(join(fx.daemon.stateDir, 'jobs', daemonJobId, 'supervisor.lock'));
    });
    const job = await settled(run.chatId);
    writeFileSync(file('older.go'), '');

    expect(job).toMatchObject({
      state: 'lost',
      result: { outcomeUnknown: true, cause: 'daemon_restarted' },
    });
  });
});
