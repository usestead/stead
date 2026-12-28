/**
 * How a Chat-to-Chat message acts on a live Run that is not looking for pending
 * items (chat-messaging): the worker signal, the wake of a Run that waits on a
 * job, and the messages that must do neither. One steer of the owner stands
 * beside the message for the signal that crosses processes (run-steering D6).
 *
 * Needs TEST_DATABASE_URL; run by `test:integration`.
 */

import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { NotFoundException } from '@nestjs/common';
import { eq } from 'drizzle-orm';

import { ChatMessageDeliveriesRepository } from '../chats/chat-message-deliveries.repository';
import { runs, type ChatJob, type Run } from '../db/schema';
import { type PermissionMode } from '../db/schema/permission-mode';
import { InstanceConfigService } from '../instance-config/instance-config.service';
import { useChatMessageRunsFixture } from '../testing/chat-message-runs.test-fixture';
import { answer, call, flatten } from '../testing/run-segments.test-fixture';
import { type ScriptedStep } from '../testing/scripted-model-step';
import { waitFor } from '../testing/support';
import {
  bootWorkerHarness,
  createUser,
  type WorkerHarness,
} from '../testing/worker-harness';
import { nativeReadTool } from '../tools/native-files';
import { RunAbortRegistry } from './control/run-abort-registry';
import * as runControl from './run-control';
import { RUNS_QUEUE } from './run-queues';
import { RunWaitService } from './run-wait.service';
import { RunsRepository } from './runs-repository';

if (!process.env['TEST_DATABASE_URL']) {
  throw new Error(
    'chat-message-signal.integration.test.ts requires TEST_DATABASE_URL; run it with `pnpm --filter api test:integration`.',
  );
}

vi.setConfig({ testTimeout: 90_000 });

afterEach(() => vi.restoreAllMocks());

describe('a Chat-to-Chat message for a Run that a worker executes', () => {
  const t = useChatMessageRunsFixture('message-signal', {
    runsConcurrency: 1,
    localMachine: 'message-signal-host',
    allowedTools: ['bash', 'read', 'wait'],
  });

  async function endedSource(permissionMode: PermissionMode) {
    const source = await t.sourceRun(permissionMode);
    await t.fx.terminal(source.id);

    return source;
  }

  /** An owner Run of Chat B whose first request makes one tool call. */
  async function liveRun(
    first: ScriptedStep,
    permissionMode: PermissionMode = 'default',
    beforeCall?: (chatId: string) => Promise<void>,
  ) {
    const chat = await t.createChat();
    const modelId = chat.modelSelection?.selector ?? '';
    let started = false;

    t.fx.harness.models.register(modelId, {
      kind: 'step-script',
      steps: [first, answer('the last reply')],
      beforeStep: async () => {
        if (started) return;
        started = true;
        await beforeCall?.(chat.id);
      },
    });

    return t.send(chat.id, { permissionMode });
  }

  /** A command that ends only when the test lets it, or after 30 seconds. */
  async function foregroundCommand(permissionMode: PermissionMode = 'default') {
    const base = join(t.fx.directory, randomUUID());

    const run = await liveRun(
      call('command', 'bash', {
        command: `echo $$ > ${base}.pid; for i in $(seq 300); do [ -f ${base}.end ] && break; sleep 0.1; done; echo finished`,
        cwd: t.fx.directory,
      }),
      permissionMode,
    );

    const pid = await waitFor(
      async () =>
        Number(await readFile(`${base}.pid`, 'utf8').catch(() => '')) ||
        undefined,
      20_000,
      'the foreground command to start',
    );

    return { run, pid, end: () => writeFile(`${base}.end`, '') };
  }

  const eventsOf = async (runId: string, type: string) =>
    (await t.fx.events(runId))
      .filter(({ eventType }) => eventType === type)
      .map(({ payload }) => payload);

  it('A message arrives during a foreground command', async () => {
    const source = await endedSource('default');
    const { run, pid, end } = await foregroundCommand();

    const { item } = await t.write(source, run.chatId, 'round 3');

    expect((await t.fx.terminal(run.id)).status).toBe('completed');
    expect(await eventsOf(run.id, 'tool.completed')).toMatchObject([
      { status: 'success', output: { backgrounded: true, cause: 'message' } },
    ]);
    expect(await eventsOf(run.id, 'run.delivered')).toMatchObject([
      { cause: 'chat', deliveryIds: [item.id] },
    ]);
    expect(
      flatten(t.fx.harness.models.prompts.at(-1) ?? []).join('\n'),
    ).toContain('round 3');
    // The command continues as a job: the test never let it end.
    expect(process.kill(pid, 0)).toBe(true);
    await end();
  });

  describe('from another process', () => {
    let other: WorkerHarness;

    // It consumes no `runs`, so it executes none and has no listener. Only the
    // database links it to the worker.
    beforeAll(async () => {
      other = await bootWorkerHarness({
        runsConcurrency: null,
        queueSchema: t.fx.harness.queueSchema,
      });
    });

    afterAll(() => other.close());

    /** The command moved before its bound, for an item with this cause. */
    async function expectMoved(run: Run, pid: number, cause: string) {
      expect((await t.fx.terminal(run.id)).status).toBe('completed');
      expect(await eventsOf(run.id, 'tool.completed')).toMatchObject([
        { status: 'success', output: { backgrounded: true, cause: 'message' } },
      ]);
      expect(await eventsOf(run.id, 'run.delivered')).toMatchObject([
        { cause },
      ]);
      expect(process.kill(pid, 0)).toBe(true);
    }

    it('A steer reaches a dedicated worker', async () => {
      const { run, pid, end } = await foregroundCommand();

      await t.send(run.chatId, { delivery: 'steer', from: other });

      await expectMoved(run, pid, 'steer');
      await end();
    });

    it('A message that one worker writes reaches the Run of another worker', async () => {
      const { run, pid, end } = await foregroundCommand();
      // The command holds the only slot of the worker, so the other one claims
      // this Run.
      const source = await t.sourceRun();
      const context = await t.claim(source, other);

      expect(
        await t.callWrite(context, `chat://${run.chatId}`, { from: other }),
      ).toMatchObject({ status: 'success', delivery: 'steered' });

      // The worker finds the Run ended when it takes its job.
      await t.settle(source, 'completed');
      await expectMoved(run, pid, 'chat');
      await end();
    });
  });

  it('a message that is not eligible leaves the command in the foreground', async () => {
    const source = await endedSource('default');
    const { run, end } = await foregroundCommand('bypass');
    const notify = vi.spyOn(runControl, 'notifyRunControl');

    await t.write(source, run.chatId, 'round 3');

    const signals = notify.mock.calls.length;
    await end();
    expect((await t.fx.terminal(run.id)).status).toBe('completed');
    // The worker checks a signal again, so only this shows that none was sent.
    expect(signals).toBe(0);
    const [completed] = await eventsOf(run.id, 'tool.completed');
    expect(completed).toMatchObject({ output: { stdout: 'finished\n' } });
    expect(completed).not.toHaveProperty('output.backgrounded');
    expect(await eventsOf(run.id, 'run.delivered')).toEqual([]);
  });

  it('a message whose signal is lost waits for the step boundary', async () => {
    const source = await endedSource('default');
    const { run, end } = await foregroundCommand();

    // A stored item without a signal: the admission would send one.
    const item = await t.fx.db((tx) =>
      new ChatMessageDeliveriesRepository(tx).insertPending({
        chatId: run.chatId,
        ownerUserId: t.fx.userId,
        senderChatId: source.chatId,
        kind: 'written',
        writeBack: false,
        title: null,
        body: 'round 3',
        sourceRun: source,
      }),
    );

    await end();

    expect((await t.fx.terminal(run.id)).status).toBe('completed');
    expect(await eventsOf(run.id, 'tool.completed')).toMatchObject([
      { output: { stdout: 'finished\n' } },
    ]);
    expect(await eventsOf(run.id, 'run.delivered')).toMatchObject([
      { cause: 'chat', deliveryIds: [item.id] },
    ]);
  });

  it('A read does not yield', async () => {
    const source = await endedSource('default');
    const path = join(t.fx.directory, 'read.txt');
    await writeFile(path, 'the text of the file\n');
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const original = { ...nativeReadTool };

    vi.spyOn(nativeReadTool, 'execute').mockImplementation(
      async (context, args) => {
        entered.resolve();
        await release.promise;

        return original.execute(context, args);
      },
    );

    const run = await liveRun(call('look', 'read', { path }));
    await entered.promise;
    const segment = t.service(RunAbortRegistry).segmentOf(run.id);

    try {
      await t.write(source, run.chatId, 'round 3');
      await vi.waitFor(() =>
        expect(segment?.control.yield.signal.aborted).toBe(true),
      );
      expect(await eventsOf(run.id, 'tool.completed')).toEqual([]);
    } finally {
      release.resolve();
    }

    await t.fx.terminal(run.id);
    const [completed] = await eventsOf(run.id, 'tool.completed');
    expect(completed).toMatchObject({ status: 'success' });
    expect(JSON.stringify(completed)).toContain('the text of the file');
    expect(await eventsOf(run.id, 'run.delivered')).toMatchObject([
      { cause: 'chat' },
    ]);
  });

  /** A Run of Chat B that waits on its own background job. */
  async function waitingRun(permissionMode: PermissionMode = 'default') {
    let job: ChatJob | undefined;

    const run = await liveRun(
      call('wait-for-build', 'wait', {
        jobs: ['job://bash-1'],
        timeout: 3600,
      }),
      permissionMode,
      async (chatId) => {
        job = await t.startJob(await t.latestRun(chatId));
      },
    );

    await waitFor(
      async () =>
        (await t.requireRun(run.id)).status === 'awaiting_jobs' || undefined,
      20_000,
      'the Run to wait on its job',
    );

    if (!job) throw new Error('The Run has no job.');

    // The resumed attempt starts its script again.
    t.fx.harness.models.register(run.modelId, {
      kind: 'step-script',
      steps: [answer('after the wait')],
    });

    return { run, job };
  }

  /** The Run took `itemId` after one wake, and its job still runs. */
  async function expectWokenBy(run: Run, itemId: string) {
    expect((await t.fx.terminal(run.id)).status).toBe('completed');
    expect(await eventsOf(run.id, 'run.resumed')).toMatchObject([
      { cause: 'interrupted' },
    ]);
    expect(await eventsOf(run.id, 'tool.completed')).toMatchObject([
      {
        toolCallId: 'wait-for-build',
        output: {
          ended: 'interrupted',
          jobs: [{ locator: 'job://bash-1', state: 'running' }],
        },
      },
    ]);
    expect(await eventsOf(run.id, 'run.delivered')).toMatchObject([
      { cause: 'chat', deliveryIds: [itemId] },
    ]);
  }

  it('A message wakes a Run that waits on a job', async () => {
    const source = await endedSource('default');
    const { run } = await waitingRun();

    const { item } = await t.write(source, run.chatId, 'round 3');

    await expectWokenBy(run, item.id);
  });

  it('The owner withdraws the message that held another', async () => {
    const low = await endedSource('default');
    const high = await endedSource('bypass');
    const { run } = await waitingRun('bypass');
    const held = await t.write(low, run.chatId, 'low body');
    const { item } = await t.write(high, run.chatId, 'high body');
    const waiting = await t.requireRun(run.id);

    const other = await createUser(t.fx.harness.db, 'message-signal-other');
    await expect(
      t.withdraw(run.chatId, held.item.id, other),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(await t.pendingIds(run.chatId)).toEqual([held.item.id, item.id]);
    expect(await t.requireRun(run.id)).toEqual(waiting);
    expect(waiting.status).toBe('awaiting_jobs');

    await t.withdraw(run.chatId, held.item.id);

    await expectWokenBy(run, item.id);
  });
});

describe('a Chat-to-Chat message for a live Run in a stored state', () => {
  const t = useChatMessageRunsFixture('message-signal-state');

  /** A turn Run of the owner that an attempt executes; no worker runs here. */
  async function runningRun(permissionMode: PermissionMode = 'default') {
    const run = await t.send((await t.createChat()).id, { permissionMode });

    const started = await t.fx.db((tx) =>
      new RunsRepository(tx).markStarted(run.id, t.fx.userId),
    );

    if (!started) throw new Error('The Run did not start.');

    return started;
  }

  async function runWithJob(permissionMode?: PermissionMode) {
    const run = await runningRun(permissionMode);

    return { run, job: await t.startJob(run) };
  }

  const suspend = ({ run, job }: { run: Run; job: ChatJob }) =>
    t.service(RunWaitService).suspend({
      runId: run.id,
      chatId: run.chatId,
      userId: t.fx.userId,
      attemptId: run.activeAttemptId ?? '',
      toolCallId: job.toolCallId,
      toolInput: { jobs: [job.id], timeout: 3600 },
      jobIds: [job.id],
      deadline: new Date(Date.now() + 3_600_000).toISOString(),
      parts: [{ type: 'tool-call', id: job.toolCallId }],
      steps: { [job.toolCallId]: 0 },
    });

  async function waitingRun(permissionMode?: PermissionMode) {
    const seeded = await runWithJob(permissionMode);
    expect(await suspend(seeded)).toEqual({ kind: 'suspended' });

    return seeded;
  }

  const resumes = async (run: Run) =>
    (await t.fx.types(run.id)).filter((type) => type === 'run.resumed').length;

  it('a message that is not eligible wakes no Run', async () => {
    const source = await t.sourceRun('default');
    const { run } = await waitingRun('bypass');
    const waiting = await t.requireRun(run.id);

    const { item } = await t.write(source, run.chatId);

    expect(await t.requireRun(run.id)).toEqual(waiting);
    expect(waiting.status).toBe('awaiting_jobs');
    expect(await resumes(run)).toBe(0);
    expect(await t.pendingIds(run.chatId)).toEqual([item.id]);
  });

  it.each([
    [
      'An eligible chat item is pending before the wait',
      'default',
      { kind: 'ready', cause: 'interrupted' },
      'running_model',
    ],
    [
      'a pending message that is not eligible does not prevent the wait',
      'bypass',
      { kind: 'suspended' },
      'awaiting_jobs',
    ],
  ] as const)('%s', async (_title, permissionMode, outcome, status) => {
    const source = await t.sourceRun('default');
    const seeded = await runWithJob(permissionMode);
    await t.write(source, seeded.run.chatId);

    expect(await suspend(seeded)).toEqual(outcome);
    expect((await t.requireRun(seeded.run.id)).status).toBe(status);
  });

  /** A Run that waits on a usage limit. */
  async function quotaWaitingRun(permissionMode?: PermissionMode) {
    const run = await runningRun(permissionMode);
    const wakeAt = new Date(Date.now() + 86_400_000).toISOString();

    await t.service(RunWaitService).suspendForQuota({
      runId: run.id,
      chatId: run.chatId,
      userId: t.fx.userId,
      attemptId: run.activeAttemptId ?? '',
      awaiting: {
        kind: 'quota',
        failureClass: 'quota_exhausted',
        resetsAt: wakeAt,
        wakeAt,
        resumeAt: 'request',
        waitCount: 1,
      },
      parts: [],
      steps: {},
    });
    const waiting = await t.requireRun(run.id);
    expect(waiting.status).toBe('awaiting_quota');

    return waiting;
  }

  async function compactionRun() {
    const turn = await t.send((await t.createChat()).id);
    await t.settle(turn, 'completed');
    const compaction = await t.compact(turn.chatId);
    expect(compaction).toMatchObject({
      kind: 'compaction',
      permissionMode: 'default',
    });

    return compaction;
  }

  it('A message arrives during a quota wait', async () => {
    const source = await t.sourceRun('default');
    const waiting = await quotaWaitingRun();
    const notify = vi.spyOn(runControl, 'notifyRunControl');

    const { item } = await t.write(source, waiting.chatId);

    expect(await t.requireRun(waiting.id)).toEqual(waiting);
    expect(await resumes(waiting)).toBe(0);
    expect(notify).not.toHaveBeenCalled();
    expect(await t.pendingIds(waiting.chatId)).toEqual([item.id]);
  });

  it('A compaction Run gets no signal', async () => {
    const source = await t.sourceRun('bypass');
    const compaction = await compactionRun();
    const notify = vi.spyOn(runControl, 'notifyRunControl');

    const { item } = await t.write(source, compaction.chatId);

    expect(notify).not.toHaveBeenCalled();
    expect(await t.requireRun(compaction.id)).toEqual(compaction);
    expect(await t.pendingIds(compaction.chatId)).toEqual([item.id]);
  });

  it.each([
    ['a quota wait', () => quotaWaitingRun('bypass')],
    ['a compaction Run', compactionRun],
  ])('a withdrawal during %s signals nothing', async (_case, start) => {
    const run = await start();
    const { low, high } = await heldPair(run.chatId);
    const notify = vi.spyOn(runControl, 'notifyRunControl');

    await t.withdraw(run.chatId, low);

    expect(notify).not.toHaveBeenCalled();
    expect(await t.requireRun(run.id)).toEqual(run);
    expect(await resumes(run)).toBe(0);
    expect(await t.pendingIds(run.chatId)).toEqual([high]);
  });

  it('a message wakes a Run whose deadline job is gone', async () => {
    const source = await t.sourceRun('default');
    const { run } = await waitingRun();
    const lost = randomUUID();
    await t.fx.db((tx) =>
      tx.update(runs).set({ currentJobId: lost }).where(eq(runs.id, run.id)),
    );
    const { queue } = t.fx.harness;
    expect(await queue.jobState(RUNS_QUEUE, lost)).toBe('absent');

    await t.write(source, run.chatId);

    const woken = await t.requireRun(run.id);
    expect(woken.status).toBe('queued');
    expect(await resumes(run)).toBe(1);
    expect(await queue.jobState(RUNS_QUEUE, woken.currentJobId ?? '')).toBe(
      'queued',
    );
  });

  it('The recipient Chat has a stuck Run', async () => {
    const source = await t.sourceRun('default');
    // The queue holds no job for this Run, and it started long ago.
    vi.spyOn(t.fx.harness.dispatch, 'dispatch').mockResolvedValueOnce();
    const { id, chatId } = await runningRun();
    await t.fx.db((tx) =>
      tx
        .update(runs)
        .set({ startedAt: new Date(Date.now() - 86_400_000) })
        .where(eq(runs.id, id)),
    );
    const stuck = await t.requireRun(id);

    const { item, startedRunId } = await t.write(source, chatId);

    expect(startedRunId).toBeUndefined();
    expect(stuck.status).toBe('running_model');
    expect(await t.requireRun(id)).toEqual(stuck);
    expect(await t.pendingIds(chatId)).toEqual([item.id]);
    expect(await t.runsOf(chatId)).toHaveLength(1);

    // A send of the owner proves that the Run was stuck.
    await t.send(chatId);
    expect((await t.requireRun(id)).status).toBe('expired');
  });

  it.each([
    ['message', 'interrupted'],
    ['settlement', 'settled'],
  ] as const)(
    'a message and a job settlement together wake the Run one time: %s first',
    async (first, cause) => {
      const source = await t.sourceRun('default');
      const { run, job } = await waitingRun();
      let second: Promise<unknown> | undefined;

      if (first === 'message') {
        await t.write(source, run.chatId, 'round 3', async () => {
          second = t.settleJob(job);
          await t.chatLockWaiter();
        });
      } else {
        await holdNextEnqueue(
          () => t.settleJob(job),
          () => {
            second = t.write(source, run.chatId, 'round 3');
          },
        );
      }

      await second;

      const woken = await t.requireRun(run.id);
      expect(woken.status).toBe('queued');
      expect(
        (await t.fx.events(run.id))
          .filter(({ eventType }) => eventType === 'run.resumed')
          .map(({ payload }) => payload),
      ).toMatchObject([{ cause }]);
      expect(
        await t.fx.harness.queue.jobState(RUNS_QUEUE, woken.currentJobId ?? ''),
      ).toBe('queued');
      expect(await t.pendingIds(run.chatId)).toHaveLength(2);
    },
  );

  /**
   * Run `work` up to its queue insert, which it makes while it holds the Chat.
   * Then start `other`, and let `work` go on when `other` waits for the Chat.
   */
  async function holdNextEnqueue<T>(
    work: () => Promise<T>,
    other: () => void,
  ): Promise<T> {
    const { dispatch } = t.fx.harness;

    const held = vi
      .spyOn(dispatch, 'enqueueInTransaction')
      .mockImplementationOnce(async (tx, job, options) => {
        other();
        await t.chatLockWaiter();
        held.mockRestore();

        return dispatch.enqueueInTransaction(tx, job, options);
      });

    return work();
  }

  it.each([
    ['wakes it', 'default', 'queued', 1],
    ['and is not eligible leaves it', 'bypass', 'awaiting_jobs', 0],
  ] as const)(
    'a message that meets a Run on its way to a wait %s',
    async (_effect, permissionMode, status, wakes) => {
      const source = await t.sourceRun('default');
      const seeded = await runWithJob(permissionMode);
      let written: Promise<unknown> | undefined;

      const outcome = await holdNextEnqueue(
        () => suspend(seeded),
        () => {
          written = t.write(source, seeded.run.chatId);
        },
      );

      await written;

      expect(outcome).toEqual({ kind: 'suspended' });
      expect((await t.requireRun(seeded.run.id)).status).toBe(status);
      expect(await resumes(seeded.run)).toBe(wakes);
    },
  );

  it.each([
    ['does not wait', 'default', { kind: 'ready', cause: 'interrupted' }],
    ['waits if it is not eligible', 'bypass', { kind: 'suspended' }],
  ] as const)(
    'a Run that meets a message on its way to a wait %s',
    async (_effect, permissionMode, outcome) => {
      const source = await t.sourceRun('default');
      const seeded = await runWithJob(permissionMode);
      let suspended: ReturnType<typeof suspend> | undefined;

      await t.write(source, seeded.run.chatId, 'round 3', async () => {
        suspended = suspend(seeded);
        await t.chatLockWaiter();
      });

      expect(await suspended).toEqual(outcome);
      expect(await resumes(seeded.run)).toBe(0);
    },
  );

  /** A message that is not eligible for a `bypass` Run, then one that is. */
  async function heldPair(chatId: string) {
    const [low, high] = [
      await t.sourceRun('default'),
      await t.sourceRun('bypass'),
    ];

    return {
      low: (await t.write(low, chatId)).item.id,
      high: (await t.write(high, chatId)).item.id,
    };
  }

  it('a withdrawal signals the worker of a Run while an eligible message is pending', async () => {
    const run = await runningRun('bypass');
    const { low, high } = await heldPair(run.chatId);
    const notify = vi.spyOn(runControl, 'notifyRunControl');

    await t.withdraw(run.chatId, low);

    expect(notify).toHaveBeenCalledExactlyOnceWith(expect.anything(), {
      runId: run.id,
      kind: 'steer',
    });

    await t.withdraw(run.chatId, high);

    expect(notify).toHaveBeenCalledTimes(1);
    expect(await t.requireRun(run.id)).toEqual(run);
    expect(await t.pendingIds(run.chatId)).toEqual([]);
  });

  it('a withdrawal that leaves only a message that is not eligible signals no worker', async () => {
    const run = await runningRun('bypass');
    const { low, high } = await heldPair(run.chatId);
    const notify = vi.spyOn(runControl, 'notifyRunControl');

    await t.withdraw(run.chatId, high);

    expect(run.status).toBe('running_model');
    expect(notify).not.toHaveBeenCalled();
    expect(await t.pendingIds(run.chatId)).toEqual([low]);
  });

  it('a withdrawal that frees no message wakes no Run', async () => {
    const { run } = await waitingRun('bypass');
    const { low, high } = await heldPair(run.chatId);
    const waiting = await t.requireRun(run.id);

    await t.withdraw(run.chatId, high);

    expect(await t.requireRun(run.id)).toEqual(waiting);
    expect(await resumes(run)).toBe(0);
    expect(await t.pendingIds(run.chatId)).toEqual([low]);
  });

  it('The owner withdraws the oldest message on a Chat with no live Run', async () => {
    const blocked = await t.sourceRun('read-only');
    const source = await t.sourceRun('default');
    const run = await runningRun('bypass');
    const first = await t.write(blocked, run.chatId);
    const { item } = await t.write(source, run.chatId);
    const { tools } = t.service(InstanceConfigService).config;
    const enabled = tools.permissionModes;
    // The first message has no mode to start with, so it holds the second.
    tools.permissionModes = ['default', 'bypass'];

    try {
      await t.settle(run, 'completed');
      expect(await t.pendingIds(run.chatId)).toEqual([first.item.id, item.id]);

      await t.withdraw(run.chatId, first.item.id);

      expect(await t.runsOf(run.chatId)).toHaveLength(1);
      expect(await t.pendingIds(run.chatId)).toEqual([item.id]);

      // The message is not eligible for this Run, so its completion starts one.
      const next = await t.send(run.chatId, { permissionMode: 'bypass' });
      expect(await t.pendingIds(run.chatId)).toEqual([item.id]);
      await t.settle(next, 'completed');

      const started = await t.latestRun(run.chatId);
      expect(started).toMatchObject({ origin: 'agent', status: 'queued' });
      expect(await t.fx.itemState(item.id)).toMatchObject({
        state: 'delivered',
        runId: started.id,
      });
    } finally {
      tools.permissionModes = enabled;
    }
  });

  it.each([
    ['frees a message wakes it', 'low', 'queued', 1],
    ['frees none leaves it', 'high', 'awaiting_jobs', 0],
  ] as const)(
    'a withdrawal that meets a Run on its way to a wait and %s',
    async (_effect, target, status, wakes) => {
      const seeded = await runWithJob('bypass');
      const pair = await heldPair(seeded.run.chatId);
      let withdrawn: Promise<unknown> | undefined;

      const outcome = await holdNextEnqueue(
        () => suspend(seeded),
        () => {
          withdrawn = t.withdraw(seeded.run.chatId, pair[target]);
        },
      );

      await withdrawn;

      expect(outcome).toEqual({ kind: 'suspended' });
      expect((await t.requireRun(seeded.run.id)).status).toBe(status);
      expect(await resumes(seeded.run)).toBe(wakes);
    },
  );

  it('a Run that meets a withdrawal on its way to a wait does not wait', async () => {
    const seeded = await runWithJob('bypass');
    const { low } = await heldPair(seeded.run.chatId);
    const { notifyRunControl } = runControl;
    let suspended: ReturnType<typeof suspend> | undefined;

    // The withdrawal holds the Chat and has not committed when the Run comes.
    vi.spyOn(runControl, 'notifyRunControl').mockImplementationOnce(
      async (...args) => {
        suspended = suspend(seeded);
        await t.chatLockWaiter();
        await notifyRunControl(...args);
      },
    );
    await t.withdraw(seeded.run.chatId, low);

    expect(await suspended).toEqual({ kind: 'ready', cause: 'interrupted' });
    expect((await t.requireRun(seeded.run.id)).status).toBe('running_model');
  });
});
