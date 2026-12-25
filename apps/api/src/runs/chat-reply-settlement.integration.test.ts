/**
 * The end of a Run of a message-started turn enqueues one job in its own
 * transaction (chat-messaging D5), on the production services against Postgres
 * and pg-boss. The second half runs whole exchanges of two Chats on workers.
 *
 * Needs TEST_DATABASE_URL; run by `test:integration`.
 */

import { randomUUID } from 'node:crypto';

import { PgBossService } from '@wavezync/nestjs-pgboss';
import { asc, eq, sql } from 'drizzle-orm';

import {
  chatDeliveries,
  messages,
  runs,
  type Chat,
  type Run,
} from '../db/schema';
import { InstanceConfigService } from '../instance-config/instance-config.service';
import { insertBashMonitors } from '../testing/bash-monitor-rows';
import { type Db } from '../db/tenant-db.service';
import { ProviderFailure } from '../models/provider-failure';
import { PgBossQueueService } from '../queue/pgboss/pgboss-queue.service';
import { type Queue } from '../queue/queue';
import { useChatMessageRunsFixture } from '../testing/chat-message-runs.test-fixture';
import { answer, flatten } from '../testing/run-segments.test-fixture';
import { createUser } from '../testing/worker-harness';
import { waitFor } from '../testing/support';
import { ChatMessageReplyService } from './chat-messages/chat-message-reply.service';
import { MessageRunService } from './chat-messages/message-run.service';
import { RUN_TIMEOUT_ABORT_REASON } from './execution/run-abort-classification';
import { MonitorRunService } from './monitor-run.service';
import { RunExecutionService } from './run-execution.service';
import { RunWaitService } from './run-wait.service';
import { RunsRepository } from './runs-repository';

if (!process.env['TEST_DATABASE_URL']) {
  throw new Error(
    'chat-reply-settlement.integration.test.ts requires TEST_DATABASE_URL; run it with `pnpm --filter api test:integration`.',
  );
}

vi.setConfig({ testTimeout: 90_000 });

type Fixture = ReturnType<typeof useChatMessageRunsFixture>;

/** The Chat-to-Chat messages that a Chat got, oldest first. */
const receivedIn = (t: Fixture, chatId: string) =>
  t.fx.db((tx) =>
    tx
      .select()
      .from(chatDeliveries)
      .where(eq(chatDeliveries.chatId, chatId))
      .orderBy(asc(chatDeliveries.position)),
  );

const kindsIn = async (t: Fixture, chatId: string) =>
  (await receivedIn(t, chatId)).map(({ messageKind }) => messageKind);

const send = (t: Fixture, run: Run) =>
  t
    .service(ChatMessageReplyService)
    .send({ runId: run.id, userId: t.fx.userId });

describe('the job of an ended Run', () => {
  const t = useChatMessageRunsFixture('chat-reply-end', {
    allowedTools: ['bash', 'monitor', 'read'],
  });

  afterEach(() => vi.restoreAllMocks());

  /** Chat A wrote to an idle Chat B, which started `run`. Chat A is idle. */
  async function startedTurn() {
    const b = await t.settle(await t.sourceRun(), 'completed');
    const source = await t.settle(await t.sourceRun(), 'completed');
    const { startedRunId = '' } = await t.write(source, b.chatId);

    return { a: source.chatId, run: await t.requireRun(startedRunId) };
  }

  const theJobOf = (run: Run) => [
    { id: run.id, runId: run.id, userId: run.userId },
  ];

  /**
   * The queue refuses the first jobs that name `run`, one for each refusal, and
   * takes the later ones. Other services of the worker use the same queue.
   */
  function refuseJobsOf(
    run: Run,
    refusals: Array<(tx: Db | undefined) => Promise<void>>,
  ) {
    const queue: Queue = new PgBossQueueService(t.service(PgBossService));
    const enqueued: Array<string> = [];

    vi.spyOn(t.fx.harness.queue, 'enqueue').mockImplementation(
      async (definition, data, options) => {
        if ('runId' in data && data.runId === run.id) {
          enqueued.push(definition.name);
          await refusals.shift()?.(options?.tx);
        }

        return queue.enqueue(definition, data, options);
      },
    );

    return enqueued;
  }

  /** The queue lost the job of the Run, which makes the Run stuck. */
  const loseJob = (run: Run) =>
    t.fx.db((tx) =>
      tx
        .update(runs)
        .set({ currentJobId: randomUUID() })
        .where(eq(runs.id, run.id)),
    );

  /** An error that ends a transaction without a savepoint. */
  const databaseError = async (tx: Db | undefined) =>
    void (await tx?.execute(sql`SELECT 1 / 0`));

  const queueDown = () => Promise.reject(new Error('injected queue failure'));

  it.each(['completed', 'failed', 'expired'] as const)(
    'A Run that ends %s has one job, named by the Run',
    async (status) => {
      const { run } = await startedTurn();
      expect(await t.replyJobs(run)).toEqual([]);

      await t.settle(run, status);
      expect(await t.replyJobs(run)).toEqual(theJobOf(run));

      // A second writer loses, and it enqueues nothing.
      await t.settle(run, 'failed');
      expect((await t.requireRun(run.id)).status).toBe(status);
      expect(await t.replyJobs(run)).toHaveLength(1);
    },
  );

  it('A cancelled Run has no job', async () => {
    const { run } = await startedTurn();

    expect((await t.settle(run, 'cancelled')).status).toBe('cancelled');

    expect(await t.replyJobs(run)).toEqual([]);
  });

  it('A Stop sends nothing for a Run that ends completed, although it has a job', async () => {
    const { a, run } = await startedTurn();
    await t.storePartialReply(run);
    await t.fx.db((tx) =>
      new RunsRepository(tx).requestCancel(run.id, t.fx.userId),
    );

    const ended = await t.settle(run, 'completed');
    expect(await t.replyJobs(run)).toHaveLength(1);
    await send(t, ended);

    expect(await receivedIn(t, a)).toEqual([]);
    expect(await t.fx.types(run.id)).not.toContain('chat_message.dropped');
  });

  it('A Run that expires at its claim has one job', async () => {
    const { run } = await startedTurn();

    await t.service(RunExecutionService).claimRun({
      runId: run.id,
      chatId: run.chatId,
      userId: t.fx.userId,
      abortSignal: AbortSignal.abort(RUN_TIMEOUT_ABORT_REASON),
    });

    expect((await t.requireRun(run.id)).status).toBe('expired');
    expect(await t.replyJobs(run)).toEqual(theJobOf(run));
  });

  it('A Run that the owner stopped before its claim has no job', async () => {
    const { run } = await startedTurn();
    await t.fx.db((tx) =>
      new RunsRepository(tx).requestCancel(run.id, t.fx.userId),
    );

    await t.service(RunExecutionService).claimRun({
      runId: run.id,
      chatId: run.chatId,
      userId: t.fx.userId,
    });

    expect((await t.requireRun(run.id)).status).toBe('cancelled');
    expect(await t.replyJobs(run)).toEqual([]);
  });

  it('A stuck Run that an owner send expires has one job, which sends the notice', async () => {
    const { a, run } = await startedTurn();
    await loseJob(run);

    const next = await t.send(run.chatId);

    const ended = await t.requireRun(run.id);
    expect(ended.status).toBe('expired');
    expect(await t.replyJobs(run)).toEqual(theJobOf(run));
    await send(t, ended);
    expect(await receivedIn(t, a)).toMatchObject([
      { messageKind: 'failure', endedRunStatus: 'expired' },
    ]);

    // The Run of the owner that took the place owes nothing.
    await t.settle(next, 'completed');
    expect(await t.replyJobs(next)).toEqual([]);
  });

  it('A stuck Run expires when the queue refuses the job of its notice', async () => {
    const { run } = await startedTurn();
    await loseJob(run);
    const enqueued = refuseJobsOf(run, [databaseError]);

    const next = await t.send(run.chatId);

    expect(enqueued).toEqual(['chat-message-replies']);
    expect((await t.requireRun(run.id)).status).toBe('expired');
    expect(await t.fx.types(run.id)).toContain('run.expired');
    expect(next).toMatchObject({ origin: 'owner', status: 'queued' });
    expect(await t.fx.lines(run.chatId)).toContain('user:owner text');
    expect(await t.replyJobs(run)).toEqual([]);
  });

  it('An owner Run, a job-notice Run, and a compaction Run have no job', async () => {
    const { run } = await startedTurn();
    const job = await t.startJob(run);
    await t.settle(run, 'completed');

    await t.settleJob(job);
    const notice = await t.latestRun(run.chatId);
    expect(notice).toMatchObject({ origin: 'agent', status: 'queued' });
    expect(notice.id).not.toBe(run.id);
    await t.settle(notice, 'completed');

    const compaction = await t.compact(run.chatId);
    expect(compaction.kind).toBe('compaction');
    await t.settle(compaction, 'failed');

    const owner = await t.settle(await t.send(run.chatId), 'completed');

    // The same query finds the job of the Run that the message started.
    expect(await t.replyJobs(run)).toEqual(theJobOf(run));

    for (const ended of [notice, compaction, owner])
      expect(await t.replyJobs(ended)).toEqual([]);
  });

  it.each([
    ['relay', 'completed'],
    ['failure', 'failed'],
  ] as const)('A Run that a %s started has no job', async (kind, status) => {
    const { a, run } = await startedTurn();
    await t.storePartialReply(run);
    await send(t, await t.settle(run, status));
    expect(await kindsIn(t, a)).toEqual([kind]);
    expect(await t.replyJobs(run)).toEqual(theJobOf(run));

    const answered = await t.settle(await t.latestRun(a), 'failed');

    expect(answered.origin).toBe('agent');
    expect(await t.replyJobs(answered)).toEqual([]);
  });

  it('A settlement that rolls back leaves no job, and the next one leaves one', async () => {
    const { run } = await startedTurn();
    vi.spyOn(
      t.service(MonitorRunService),
      'recheckOrdinarySettlement',
    ).mockRejectedValueOnce(new Error('injected failure after the enqueue'));

    await expect(t.settle(run, 'completed')).rejects.toThrow(
      'Could not durably settle',
    );

    expect((await t.requireRun(run.id)).finishedAt).toBeNull();
    expect(await t.replyJobs(run)).toEqual([]);

    await t.settle(run, 'completed');
    expect(await t.replyJobs(run)).toEqual(theJobOf(run));
  });

  it('A refused job rolls the end of the Run back', async () => {
    const { run } = await startedTurn();
    const enqueued = refuseJobsOf(run, [queueDown]);

    await expect(t.settle(run, 'completed')).rejects.toThrow(
      'Could not durably settle',
    );

    expect((await t.requireRun(run.id)).finishedAt).toBeNull();
    expect(await t.fx.types(run.id)).not.toContain('run.completed');
    expect(enqueued).toEqual(['chat-message-replies']);
  });

  it.each([
    ['has one job', false],
    ['stays failed when the queue also refuses its job', true],
  ])(
    'A follow-up Run that the queue refused %s',
    async (_case, refusedAgain) => {
      const { run } = await startedTurn();
      await t.storePartialReply(run);
      const failed = await t.settle(run, 'failed');
      const continued = await t.followUp(failed, 'continue');

      const enqueued = refuseJobsOf(continued, [
        queueDown,
        ...(refusedAgain ? [databaseError] : []),
      ]);

      // The API dispatches a follow-up Run after its admission commits.
      await expect(
        t.fx.harness.dispatch.dispatch({
          runId: continued.id,
          chatId: continued.chatId,
          userId: t.fx.userId,
          modelId: continued.modelId,
          userMessage: { id: continued.messageId ?? '', seq: 1, parts: [] },
        }),
      ).rejects.toThrow('injected queue failure');

      expect(await t.requireRun(continued.id)).toMatchObject({
        sourceRunId: run.id,
        status: 'failed',
      });
      expect(enqueued).toEqual(['runs', 'chat-message-replies']);
      expect(await t.fx.types(continued.id)).toContain('run.failed');
      expect(await t.replyJobs(continued)).toEqual(
        refusedAgain ? [] : theJobOf(continued),
      );
    },
  );

  it('A monitor Run in the Chat of a message-started Run has no job', async () => {
    const { run } = await startedTurn();
    const source = await t.startJob(run);
    await t.settle(run, 'completed');
    const scope = { chatId: run.chatId, ownerUserId: t.fx.userId };
    const batchId = randomUUID();
    const eligibleAt = new Date(Date.now() - 60_000);

    const monitor = await t.fx.db(async (tx) => {
      const [row] = await insertBashMonitors(tx, {
        ...scope,
        jobId: source.id,
        state: 'active',
        expiresAt: new Date(Date.now() + 3_600_000),
        stdoutObserved: 7,
        batchId,
        eligibleAt,
      });

      await tx.insert(chatDeliveries).values({
        ...scope,
        id: batchId,
        producer: 'monitor',
        senderRef: row?.id,
        mode: 'notice',
        settings: null,
        parts: [],
      });

      return row;
    });

    await t.service(MonitorRunService).tryIdle(scope, {
      monitorId: monitor?.id ?? '',
      due: eligibleAt.getTime(),
    });

    const [woken] = (await t.runsOf(run.chatId)).filter(
      ({ status }) => status === 'queued',
    );

    if (!woken) throw new Error('The monitor started no Run.');

    expect((await t.fx.itemState(batchId))?.runId).toBe(woken.id);
    await t.settle(woken, 'completed');

    expect(await t.replyJobs(woken)).toEqual([]);
    expect(await t.replyJobs(run)).toEqual(theJobOf(run));
  });

  it('A Run waits on background jobs: no job until it ends', async () => {
    const { run } = await startedTurn();
    const { attemptId = '' } = await t.claim(run);
    const job = await t.startJob(run);

    await t.service(RunWaitService).suspend({
      runId: run.id,
      chatId: run.chatId,
      userId: t.fx.userId,
      attemptId,
      toolCallId: job.toolCallId,
      toolInput: { jobs: [job.id], timeout: 3600 },
      jobIds: [job.id],
      deadline: new Date(Date.now() + 3_600_000).toISOString(),
      parts: [{ type: 'tool-call', id: job.toolCallId }],
      steps: { [job.toolCallId]: 0 },
    });

    const waiting = await t.requireRun(run.id);
    expect(waiting.status).toBe('awaiting_jobs');
    expect(await t.replyJobs(run)).toEqual([]);

    await t.settle(waiting, 'failed');
    expect(await t.replyJobs(run)).toEqual(theJobOf(run));
  });

  /** A Continue of the ended Run that completes with a reply of its own. */
  async function completedContinue(ended: Run): Promise<Run> {
    const continued = await t.followUp(ended, 'continue');
    await t.fx.db((tx) =>
      tx
        .delete(messages)
        .where(eq(messages.inReplyTo, continued.messageId ?? '')),
    );
    await t.storePartialReply(continued, [{ type: 'text', text: 'Done' }]);

    return t.settle(continued, 'completed');
  }

  it('A completed Continue of the turn has one job, which sends the relay', async () => {
    const { a, run } = await startedTurn();
    await t.storePartialReply(run);

    const continued = await completedContinue(await t.settle(run, 'failed'));

    expect(await t.replyJobs(continued)).toEqual(theJobOf(continued));
    await send(t, continued);
    expect(await receivedIn(t, a)).toMatchObject([
      { messageKind: 'relay', messageBody: 'Done', sourceRunId: continued.id },
    ]);
  });

  it('A Continue after a message of the owner has no job', async () => {
    const { run } = await startedTurn();
    const steered = await t.ownerSteer(run);
    await t.storePartialReply(steered);
    const failed = await t.settle(steered, 'failed');
    // The message ends the turn after the Run that it reached.
    expect(await t.replyJobs(failed)).toEqual(theJobOf(failed));

    const continued = await completedContinue(failed);

    expect(continued).toMatchObject({
      sourceRunId: run.id,
      status: 'completed',
    });
    expect(await t.replyJobs(continued)).toEqual([]);
  });

  it('A second enqueue for one ended Run adds no job', async () => {
    const { run } = await startedTurn();
    const ended = await t.settle(run, 'completed');

    await t.fx.db((tx) => t.fx.harness.dispatch.enqueueMessageReply(tx, ended));

    expect(await t.replyJobs(run)).toEqual(theJobOf(run));
  });

  it('Another owner enqueues nothing for the Run', async () => {
    const { run } = await startedTurn();
    const other = await createUser(t.fx.harness.db, 'reply-end-other');
    const ended = { ...run, status: 'completed' as const };
    const { dispatch, tenantDb } = t.fx.harness;

    await tenantDb.runAs(other, (tx) =>
      dispatch.enqueueMessageReply(tx, ended),
    );
    expect(await t.replyJobs(run)).toEqual([]);

    await tenantDb.runAs(t.fx.userId, (tx) =>
      dispatch.enqueueMessageReply(tx, ended),
    );
    expect(await t.replyJobs(run)).toHaveLength(1);
  });

  describe('two Chats that each owe the other a relay', () => {
    /** Each Chat has a live Run that a message of the other Chat started. */
    async function mutualTurns() {
      const a = await t.settle(await t.sourceRun(), 'completed');
      const b = await t.settle(await t.sourceRun(), 'completed');
      const toB = await t.write(a, b.chatId);
      const toA = await t.write(b, a.chatId);
      const inA = await t.requireRun(toA.startedRunId ?? '');
      const inB = await t.requireRun(toB.startedRunId ?? '');

      for (const run of [inA, inB]) await t.storePartialReply(run);

      return { inA, inB };
    }

    it('settles one while the settlement of the other is open', async () => {
      const { inA, inB } = await mutualTurns();
      let endedB: Run | undefined;

      // The settlement of A enqueued its job and holds its locks here. A lock
      // that the two share would keep B from its end.
      const messageRuns = t.service(MessageRunService);
      vi.spyOn(messageRuns, 'startAfterCompletion').mockImplementationOnce(
        async (tx, owner) => {
          await messageRuns.startAfterCompletion(tx, owner);
          endedB = await t.settle(inB, 'completed');
        },
      );

      const endedA = await t.settle(inA, 'completed');

      expect([endedA.status, endedB?.status]).toEqual([
        'completed',
        'completed',
      ]);
      expect(await t.replyJobs(inA)).toEqual(theJobOf(inA));
      expect(await t.replyJobs(inB)).toEqual(theJobOf(inB));
    });

    it('sends one relay while the transaction of the other is open', async () => {
      const { inA, inB } = await mutualTurns();
      const endedA = await t.settle(inA, 'completed');
      const endedB = await t.settle(inB, 'completed');
      const messageRuns = t.service(MessageRunService);

      // The job of A holds the lock of Chat B here.
      vi.spyOn(messageRuns, 'admit').mockImplementationOnce(
        async (tx, message) => {
          await send(t, endedB);

          return messageRuns.admit(tx, message);
        },
      );
      await send(t, endedA);

      for (const { chatId } of [inA, inB])
        expect(await kindsIn(t, chatId)).toEqual(['written', 'relay']);
    });
  });
});

describe('an exchange of two Chats on workers', () => {
  const t = useChatMessageRunsFixture('chat-reply-loop', {
    runsConcurrency: 4,
    allowedTools: ['read', 'write'],
    quotaWaitMaxSeconds: 7 * 24 * 60 * 60,
  });

  /** An idle Chat in which the owner started a `default` Run. */
  async function idleChat(): Promise<Chat> {
    const chat = await t.createChat();
    await t.fx.terminal((await t.send(chat.id)).id);

    return chat;
  }

  /** The model of the Chat answers `text`. `during` runs in its first request. */
  function script(chat: Chat, text: string, during: () => Promise<void>) {
    let first = true;

    t.fx.harness.models.register(chat.modelSelection?.selector ?? '', {
      kind: 'step-script',
      steps: [answer(text), answer(text), answer(text)],
      beforeStep: async () => {
        if (!first) return;
        first = false;
        await during();
      },
    });
  }

  /** The first request that holds the item of a message from this Chat. */
  const requestFrom = (sender: string) =>
    t.fx.harness.models.prompts
      .map((prompt) => flatten(prompt).join('\n'))
      .find((request) => request.includes(`Sender Chat: chat://${sender}\n`));

  /**
   * The model of Chat A writes to Chat B, whose model then does `during`. The
   * Run of Chat A ends first, so what comes back starts a new one.
   */
  async function exchange(during: () => Promise<void>) {
    const a = await t.createChat();
    const b = await idleChat();
    let asked = '';

    script(a, 'I asked Chat B', async () => {
      const context = await t.liveContext(a.id);
      asked = context.runId ?? '';
      expect(await t.callWrite(context, `chat://${b.id}`)).toMatchObject({
        status: 'success',
        delivery: 'started',
      });
    });
    script(b, 'Done: 3 files changed', async () => {
      await t.fx.terminal(asked);
      await during();
    });
    await t.send(a.id);

    return { a, b, asked: () => t.requireRun(asked) };
  }

  /** The Run that the first message to this Chat started. */
  const writtenRun = async (chatId: string) =>
    t.requireRun((await receivedIn(t, chatId))[0]?.runId ?? '');

  /** What came back to Chat A, and that the exchange stopped after it. */
  async function whatCameBack({
    a,
    b,
    asked,
  }: Awaited<ReturnType<typeof exchange>>) {
    await t.quiescent();
    const [message, ...others] = await receivedIn(t, a.id);
    expect(others).toEqual([]);
    expect(await kindsIn(t, b.id)).toEqual(['written']);

    const ended = await writtenRun(b.id);
    const answered = await t.requireRun(message?.runId ?? '');
    expect(message).toMatchObject({
      state: 'delivered',
      sourceRunId: ended.id,
    });
    expect(answered).toMatchObject({ origin: 'agent', status: 'completed' });

    // The Run that wrote first and the answered Run owe nothing.
    const first = await asked();
    expect(await t.replyJobs(first)).toEqual([]);
    expect(await t.replyJobs(answered)).toEqual([]);
    expect(await t.replyJobs(ended)).toHaveLength(1);
    expect(await t.runsOf(a.id)).toHaveLength(2);
    expect(await t.runsOf(b.id)).toHaveLength(2);
    // The written message and what came back.
    expect(await t.chainCount(first.writeChainId)).toBe(2);

    return { message, ended };
  }

  it('A Run ends without a write: Chat A gets the relay, answers it, and the exchange stops', async () => {
    const turn = await exchange(() => Promise.resolve());
    const { message, ended } = await whatCameBack(turn);

    expect(message).toMatchObject({
      messageKind: 'relay',
      messageBody: 'Done: 3 files changed',
    });
    // The model of Chat B read the promise that the relay kept.
    expect(requestFrom(turn.a.id)).toContain(
      'If you do not write back, the final reply of this Run goes to the sender Chat one time.',
    );
    expect(requestFrom(turn.b.id)).toMatch(
      new RegExp(
        `Final reply: chat://${turn.b.id}/${message?.replySeq}\n[^]*Done: 3 files changed\n</chat-message>`,
        'u',
      ),
    );

    // The queue can deliver the job again after its commit.
    await send(t, ended);
    expect(await receivedIn(t, turn.a.id)).toHaveLength(1);
    expect(await t.runsOf(turn.a.id)).toHaveLength(2);
  });

  it('A Run fails: Chat A gets the failure notice, and the exchange stops', async () => {
    const turn = await exchange(() =>
      Promise.reject(
        new ProviderFailure('the provider refused the request', {
          code: 'invalid_request',
        }),
      ),
    );

    const { message, ended } = await whatCameBack(turn);

    expect(ended.status).toBe('failed');
    expect(message).toMatchObject({
      messageKind: 'failure',
      messageBody: null,
      endedRunStatus: 'failed',
    });
    expect(requestFrom(turn.b.id)).toContain('ended with the status `failed`');
  });

  it('The limit drops a relay: the Run records it, and nothing goes back', async () => {
    const { runs: limits } = t.service(InstanceConfigService).config;
    const before = limits.maxWritesPerChain;

    const { a, b } = await exchange(() => {
      // The message of Chat A already took the one place.
      limits.maxWritesPerChain = 1;

      return Promise.resolve();
    });

    try {
      await t.quiescent();
    } finally {
      limits.maxWritesPerChain = before;
    }

    const ended = await writtenRun(b.id);
    expect(ended).toMatchObject({ origin: 'agent', status: 'completed' });
    expect(
      (await t.fx.events(ended.id))
        .filter(({ eventType }) => eventType === 'chat_message.dropped')
        .map(({ payload }) => payload),
    ).toEqual([
      expect.objectContaining({
        kind: 'relay',
        reason: 'write_chain_limit',
        recipientChatId: a.id,
      }),
    ]);
    expect(await receivedIn(t, a.id)).toEqual([]);
    expect(await t.runsOf(a.id)).toHaveLength(1);
    expect(await t.chainCount(ended.writeChainId)).toBe(1);
  });

  it('Two Chats that end at the same time relay to each other', async () => {
    const chats = [await idleChat(), await idleChat()] as const;
    const [a, b] = chats;
    const sources = [await t.latestRun(a.id), await t.latestRun(b.id)] as const;
    let arrived = 0;

    // Each model answers when both have their request.
    const together = async () => {
      arrived += 1;
      await waitFor(
        () => Promise.resolve(arrived === 2 || undefined),
        20_000,
        'both models',
      );
    };

    script(a, 'from Chat A', together);
    script(b, 'from Chat B', together);
    await t.write(sources[0], b.id);
    await t.write(sources[1], a.id);
    await t.quiescent();

    expect(await receivedIn(t, a.id)).toMatchObject([
      { messageKind: 'written' },
      { messageKind: 'relay', messageBody: 'from Chat B', state: 'delivered' },
    ]);
    expect(await receivedIn(t, b.id)).toMatchObject([
      { messageKind: 'written' },
      { messageKind: 'relay', messageBody: 'from Chat A', state: 'delivered' },
    ]);
  });

  it('A message that joined a Run: its item promises nothing, and nothing goes back', async () => {
    const sender = await idleChat();
    const b = await t.createChat();
    const source = await t.latestRun(sender.id);
    script(b, 'Noted', async () => void (await t.write(source, b.id)));

    const run = await t.send(b.id);
    await t.quiescent();

    expect(await receivedIn(t, b.id)).toMatchObject([
      { messageKind: 'written', state: 'delivered', runId: run.id },
    ]);
    const request = requestFrom(sender.id);
    expect(request).toContain(
      'If you do not write back, Stead sends nothing back for this message.',
    );
    expect(request).not.toContain('the final reply of this Run goes');
    expect(await t.replyJobs(run)).toEqual([]);
    expect(await receivedIn(t, sender.id)).toEqual([]);
  });

  it('A Run waits on a usage limit: no job until it ends', async () => {
    const sender = await idleChat();
    const b = await idleChat();
    script(b, 'unused', () =>
      Promise.reject(
        new ProviderFailure('weekly quota exhausted', {
          code: 'quota_exhausted',
          resetsAt: Date.now() + 24 * 60 * 60 * 1000,
        }),
      ),
    );

    const { startedRunId = '' } = await t.write(
      await t.latestRun(sender.id),
      b.id,
    );

    const waiting = await waitFor(
      async () => {
        const run = await t.requireRun(startedRunId);

        return run.status === 'awaiting_quota' ? run : undefined;
      },
      30_000,
      'the quota wait',
    );

    expect(await t.replyJobs(waiting)).toEqual([]);
    expect(await receivedIn(t, sender.id)).toEqual([]);

    await t.settle(waiting, 'failed');
    await t.quiescent();

    expect(await receivedIn(t, sender.id)).toMatchObject([
      { messageKind: 'failure', endedRunStatus: 'failed' },
    ]);
  });
});
