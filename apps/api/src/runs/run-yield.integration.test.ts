import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { RunAbortRegistry } from './control/run-abort-registry';
import { ChatJobsRepository } from '../jobs/chat-jobs.repository';
import { observeBashJob } from '../jobs/bash-registry/bash-monitor-capture';
import { MachineConnector } from '../machines/machine-connector.service';
import { nativeReadTool } from '../tools/native-files';
import { searchTool } from '../tools/search-tool';
import { type Tool } from '../tools/types';
import { waitFor } from '../testing/support';
import {
  answer,
  call,
  useSegmentsFixture,
} from '../testing/run-segments.test-fixture';

if (!process.env.TEST_DATABASE_URL)
  throw new Error(
    'run-yield.integration.test.ts requires the integration database',
  );

vi.setConfig({ testTimeout: 60_000 });

describe('Run segment yield', () => {
  const fx = useSegmentsFixture('run-yield', {
    allowedTools: ['bash', 'read', 'search'],
    localMachine: 'run-yield-host',
  });

  afterEach(() => vi.restoreAllMocks());

  it.each([false, true])(
    'returns host bash on steer, including a steer pending before the segment (%s)',
    async (pending) => {
      const seeded = await fx.seed();
      const pidFile = join(fx.directory, `pid-${randomUUID()}`);

      if (pending) await fx.storeItems(seeded.chatId, ['new direction']);

      const started = await fx.launch(seeded, [
        call('command', 'bash', {
          command: `echo $$ > ${pidFile}; exec sleep 30`,
          cwd: fx.directory,
        }),
        answer('after steer'),
      ]);

      if (!pending) {
        await waitFor(
          () => readFile(pidFile, 'utf8').catch(() => undefined),
          10_000,
          'the foreground command to start',
        );
        await fx.storeItems(
          seeded.chatId,
          ['new direction'],
          'steer',
          seeded.runId,
        );
      }

      expect((await fx.terminal(seeded.runId)).status).toBe('completed');
      const log = await fx.events(seeded.runId);

      const completed = log.findIndex(
        (event) => event.eventType === 'tool.completed',
      );

      const delivered = log.findIndex(
        (event) => event.eventType === 'run.delivered',
      );

      expect(log[completed]?.payload).toMatchObject({
        toolCallId: 'command',
        status: 'success',
        output: { backgrounded: true, cause: 'message' },
      });
      expect(log[completed]?.payload).not.toHaveProperty('interrupted');
      expect(delivered).toBeGreaterThan(completed);
      expect(log[delivered]?.payload).toMatchObject({ cause: 'steer' });
      const pid = Number((await readFile(pidFile, 'utf8')).trim());
      expect(process.kill(pid, 0)).toBe(true);
      expect(started.prompts()[1]?.at(-1)).toBe('user:new direction');
    },
  );

  it('Output from before the move is kept', async () => {
    const seeded = await fx.seed();
    const pidFile = join(fx.directory, `pid-${randomUUID()}`);

    await fx.launch(
      seeded,
      [
        call('command', 'bash', {
          command: `seq -f 'line %g' 10; echo $$ > ${pidFile}; exec sleep 30`,
          cwd: fx.directory,
        }),
        call('look', 'read', { path: 'job://bash-1/stdout' }),
        answer('after the read'),
      ],
      async (index) => {
        if (index !== 1) return;

        // The Machine takes the output through a pipe, so its file can lag.
        await waitFor(
          async () => {
            const [job] = await fx.db((tx) =>
              new ChatJobsRepository(tx).listByChat(seeded.chatId, fx.userId),
            );

            const sample =
              job &&
              (await observeBashJob(
                fx.harness.moduleRef.get(MachineConnector),
                job,
              ));

            return (
              (sample?.state === 'running' && sample.position.stdout === 71) ||
              undefined
            );
          },
          10_000,
          'the Machine to capture the ten lines',
        );
      },
    );

    await waitFor(
      () => readFile(pidFile, 'utf8').catch(() => undefined),
      10_000,
      'the command to print its lines',
    );
    await fx.storeItems(
      seeded.chatId,
      ['new direction'],
      'steer',
      seeded.runId,
    );

    expect((await fx.terminal(seeded.runId)).status).toBe('completed');

    const [moved, read] = (await fx.events(seeded.runId)).filter(
      ({ eventType }) => eventType === 'tool.completed',
    );

    expect(moved?.payload).toMatchObject({
      output: { backgrounded: true, cause: 'message' },
    });
    expect(read?.payload).toMatchObject({
      toolCallId: 'look',
      output: {
        content: Array.from(
          { length: 10 },
          (_, index) => `${index + 1}: line ${index + 1}\n`,
        ).join(''),
      },
    });
  });

  it('Two commands yield at one signal', async () => {
    const seeded = await fx.seed();

    const pidFiles = ['first', 'second'].map((name) =>
      join(fx.directory, `${name}-${randomUUID()}`),
    );

    await fx.launch(seeded, [
      pidFiles.flatMap((pidFile, index) =>
        call(`command-${index}`, 'bash', {
          command: `echo $$ > ${pidFile}; exec sleep 30`,
          cwd: fx.directory,
        }),
      ),
      answer('after steer'),
    ]);

    const pids = await waitFor(
      async () => {
        const read = await Promise.all(
          pidFiles.map((pidFile) => readFile(pidFile, 'utf8').catch(() => '')),
        );

        return read.every((text) => text.trim() !== '')
          ? read.map(Number)
          : undefined;
      },
      10_000,
      'both foreground commands to start',
    );

    await fx.storeItems(
      seeded.chatId,
      ['new direction'],
      'steer',
      seeded.runId,
    );

    expect((await fx.terminal(seeded.runId)).status).toBe('completed');

    const completed = (await fx.events(seeded.runId))
      .filter(({ eventType }) => eventType === 'tool.completed')
      .map(({ payload }) => payload);

    const yielded = {
      status: 'success',
      output: { backgrounded: true, cause: 'message' },
    };

    expect(completed).toMatchObject([yielded, yielded]);

    for (const pid of pids) expect(process.kill(pid, 0)).toBe(true);
  });

  it.each(['read', 'search'] as const)(
    'a steer waits for the %s result without aborting it',
    async (name) => {
      const filePath = join(fx.directory, 'lookup.txt');
      await writeFile(filePath, 'Run\n');
      const entered = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      const tool: Tool = name === 'read' ? nativeReadTool : searchTool;
      const original = { ...tool };
      let signal: AbortSignal | undefined;
      vi.spyOn(tool, 'execute').mockImplementation(async (context, args) => {
        signal = context.abortSignal;
        entered.resolve();
        await release.promise;

        return original.execute(context, args);
      });
      const seeded = await fx.seed();
      await fx.launch(seeded, [
        call(
          'lookup',
          name,
          name === 'read'
            ? { path: filePath }
            : { patterns: ['Run'], scopes: [fx.directory] },
        ),
        answer('after lookup'),
      ]);
      await entered.promise;

      const aborts = fx.harness.moduleRef.get(RunAbortRegistry, {
        strict: false,
      });

      const segment = aborts.segmentOf(seeded.runId);
      expect(segment).toBeDefined();

      try {
        await fx.storeItems(
          seeded.chatId,
          ['new direction'],
          'steer',
          seeded.runId,
        );
        await vi.waitFor(() =>
          expect(segment?.control.yield.signal.aborted).toBe(true),
        );
        expect(signal?.aborted).toBe(false);
        const before = await fx.events(seeded.runId);
        expect(
          before.some((event) => event.eventType === 'run.delivered'),
        ).toBe(false);
        expect(
          before.some((event) => event.eventType === 'tool.completed'),
        ).toBe(false);
      } finally {
        release.resolve();
      }

      expect((await fx.terminal(seeded.runId)).status).toBe('completed');
      const log = await fx.events(seeded.runId);

      const completed = log.findIndex(
        (event) => event.eventType === 'tool.completed',
      );

      const delivered = log.findIndex(
        (event) => event.eventType === 'run.delivered',
      );

      expect(log[completed]?.payload).toMatchObject({
        toolCallId: 'lookup',
        status: 'success',
      });
      expect(delivered).toBeGreaterThan(completed);
      expect(log[delivered]?.payload).toMatchObject({ cause: 'steer' });
    },
  );
});
