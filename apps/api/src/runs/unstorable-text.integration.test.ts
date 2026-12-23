/** Runs whose provider or model text holds a character Postgres cannot store. */
import { eq } from 'drizzle-orm';

import { chatJobs } from '../db/schema';
import {
  answer,
  call,
  useSegmentsFixture,
} from '../testing/run-segments.test-fixture';
import { dispatchRun } from '../testing/worker-harness';

if (!process.env['TEST_DATABASE_URL']) {
  throw new Error(
    'unstorable-text.integration.test.ts requires TEST_DATABASE_URL; run it with `pnpm --filter api test:integration`.',
  );
}

vi.setConfig({ testTimeout: 90_000 });

describe('text Postgres cannot store', () => {
  const fx = useSegmentsFixture('unstorable-text', {
    localMachine: 'unstorable-text-host',
    allowedTools: ['bash'],
  });

  async function runBash(input: { command: string; i?: string }) {
    const seeded = await fx.seed('bash call');
    await fx.launch(seeded, [
      call('unstorable', 'bash', { cwd: fx.directory, ...input }),
      answer('done'),
    ]);

    expect((await fx.terminal(seeded.runId)).status).toBe('completed');
    const events = await fx.events(seeded.runId);

    return {
      types: events.map(({ eventType }) => eventType),
      completed: events.find(({ eventType }) => eventType === 'tool.completed')
        ?.payload,
      jobs: await fx.db((tx) =>
        tx.select().from(chatJobs).where(eq(chatJobs.chatId, seeded.chatId)),
      ),
    };
  }

  it('fails a Run whose provider error holds NUL and a lone surrogate', async () => {
    const seeded = await fx.seed('provider error');
    fx.harness.models.register(seeded.modelId, {
      kind: 'provider-error',
      message: 'upstream\u0000refused \uD83D this',
    });
    await dispatchRun({
      queue: fx.harness.queue,
      ...seeded,
      userId: fx.userId,
    });

    expect(await fx.terminal(seeded.runId)).toMatchObject({
      status: 'failed',
      error: { message: 'upstream\uFFFDrefused \uFFFD this' },
    });
  });

  it('refuses a bash command with NUL as invalid input', async () => {
    const { completed, jobs, types } = await runBash({
      command: 'printf "a\u0000b"',
    });

    expect(completed).toMatchObject({
      output: { status: 'error', type: 'invalid_input' },
    });
    expect(types).not.toContain('native.attempt');
    expect(jobs).toEqual([]);
  });

  it('runs a bash command whose intent holds NUL', async () => {
    const { completed, jobs } = await runBash({
      command: 'printf ok',
      i: 'why\u0000now',
    });

    expect(completed).toMatchObject({
      output: { status: 'success', stdout: 'ok' },
    });
    expect(jobs).toMatchObject([{ intent: 'why\uFFFDnow' }]);
  });
});
