/**
 * The owner acts, job settlements, and Run ends that the suites of
 * message-started Runs share (chat-messaging), on the production services of a
 * worker harness. By default the harness consumes no Run, so each Run stays in
 * the state the test gives it. A message enters through `MessageRunService.admit`
 * (`write`), or through the `write` tool of a claimed Run (`claim`, `callWrite`).
 * Imported by `*.integration.test.ts` files only.
 */

import { randomUUID } from 'node:crypto';

import { eq, sql, type SQL } from 'drizzle-orm';

import { ChatLoopService } from '../chats/admission/chat-loop.service';
import { ChatDeliveriesRepository } from '../chats/chat-deliveries.repository';
import { type NewChatMessageContent } from '../chats/chat-message-deliveries.repository';
import { ChatsRepository, MessagesRepository } from '../chats/chats-repository';
import { ChatCommandsService } from '../chats/commands/chat-commands.service';
import { ChatDeliveriesService } from '../chats/deliveries/chat-deliveries.service';
import { ChatsService } from '../chats/management/chats.service';
import { FollowUpAdmissionService } from '../chats/follow-up/follow-up-admission.service';
import {
  writeChains,
  type Chat,
  type ChatJob,
  type FollowUpAction,
  type Run,
} from '../db/schema';
import { type PermissionMode } from '../db/schema/permission-mode';
import { bindOwnerRunner } from '../db/tenant-db.service';
import { InstanceConfigService } from '../instance-config/instance-config.service';
import { settleBashJob } from '../jobs/bash-registry/bash-job-store';
import {
  ChatJobsRepository,
  type JobSettlement,
} from '../jobs/chat-jobs.repository';
import { MediaService } from '../media/media.service';
import { ModelsService } from '../models/models.service';
import { ChatMessageWriter } from '../runs/chat-messages/chat-message-writer.service';
import { MessageRunService } from '../runs/chat-messages/message-run.service';
import { deliverPendingSteering } from '../runs/control/segment-delivery';
import { JobNoticeRunService } from '../runs/job-notice-run.service';
import { RunExecutionService } from '../runs/run-execution.service';
import { type TerminalRunStatus } from '../runs/run-status';
import { CHAT_MESSAGE_REPLIES_QUEUE } from '../runs/run-queues';
import { RunWaitService } from '../runs/run-wait.service';
import { RunsRepository } from '../runs/runs-repository';
import { ArtifactsRepository } from '../tools/artifacts';
import { nativeWriteTool } from '../tools/native-files';
import { type ToolContext } from '../tools/types';
import { noopQueryEmbedder } from './chat-search-query-embedder.stub';
import { noopEmbedDispatch } from './search-embed-dispatch.stub';
import { noopReindexDispatch } from './search-reindex-dispatch.stub';
import { newChatJob } from './chat-job-rows';
import { waitFor } from './support';
import {
  useSegmentsFixture,
  type SegmentFixtureOptions,
} from './run-segments.test-fixture';
import { type WorkerHarness } from './worker-harness';

export function useChatMessageRunsFixture(
  label: string,
  options: SegmentFixtureOptions = {},
) {
  const fx = useSegmentsFixture(label, {
    runsConcurrency: null,
    permissionModes: ['default', 'read-only', 'bypass'],
    ...options,
  });

  /** A production service of the worker, or of another process that `from` is. */
  const service = <T>(
    type: new (...args: Array<never>) => T,
    from: WorkerHarness = fx.harness,
  ): T => from.moduleRef.get<T>(type, { strict: false });

  /** An owned Chat whose stored selection names a model of its own. */
  async function createChat(effort: string | null = null): Promise<Chat> {
    const id = randomUUID();
    const modelId = `${label}-${id}`;
    fx.harness.models.register(modelId, { kind: 'complete', text: 'done' });

    if (effort !== null) {
      fx.harness.models.registerReasoning(modelId, {
        effortLevels: [{ value: 'low' }, { value: 'high' }],
        defaultEffort: 'low',
        cacheInvalidatedByEffortChange: false,
      });
    }

    await fx.db(async (tx) => {
      const chats = new ChatsRepository(tx);
      await chats.createIfAbsent({
        id,
        ownerUserId: fx.userId,
        title: `Chat ${label}`,
      });
      await chats.setModelSelection(id, fx.userId, {
        selector: modelId,
        effort,
        revision: 1,
      });
    });

    return chatOf(id);
  }

  async function chatOf(chatId: string): Promise<Chat> {
    const chat = await fx.db((tx) =>
      new ChatsRepository(tx).findById(chatId, fx.userId),
    );

    if (!chat) throw new Error(`Chat ${chatId} was not found.`);

    return chat;
  }

  const runsOf = (chatId: string) =>
    fx.db((tx) => new RunsRepository(tx).findByChatId(chatId, fx.userId));

  /**
   * The live Run of the Chat, which is always its newest, or the last one that
   * ended. `created_at` is the wall clock of the database, which can step back
   * between two Runs, so it alone does not find the Run that just started.
   */
  async function latestRun(chatId: string): Promise<Run> {
    const latest = await fx.db(async (tx) => {
      const runs = new RunsRepository(tx);

      return (
        (await runs.findActiveByChatId(chatId, fx.userId)) ??
        (await runs.findLatestByChatId(chatId, fx.userId))
      );
    });

    if (!latest) throw new Error(`Chat ${chatId} has no Run.`);

    return latest;
  }

  /** A message the owner sends, through the admission service of the API. */
  async function send(
    chatId: string,
    options: {
      permissionMode?: PermissionMode;
      delivery?: 'queue' | 'steer';
      messageId?: string;
      from?: WorkerHarness;
    } = {},
  ): Promise<Run> {
    const harness = options.from ?? fx.harness;

    const loop = new ChatLoopService(
      harness.tenantDb,
      harness.models,
      service(InstanceConfigService, harness),
      { createUiMessageStreamResponse: () => new Response() },
      harness.dispatch,
      new MediaService(harness.tenantDb),
      service(RunWaitService, harness),
    );

    const message = {
      chatId,
      userId: fx.userId,
      permissionMode: options.permissionMode ?? ('default' as const),
      message: {
        id: options.messageId ?? randomUUID(),
        parts: [{ type: 'text', text: 'owner text' }],
      },
    };

    await (options.delivery === undefined
      ? loop.createMessageStream(message)
      : loop.createDeliveryMessage({ ...message, delivery: options.delivery }));

    return latestRun(chatId);
  }

  /** A Run of another Chat, which the owner started in this mode. */
  const sourceRun = async (permissionMode: PermissionMode = 'default') =>
    send((await createChat()).id, { permissionMode });

  /**
   * What the sender of a message of `source` to `chat://<chatId>` commits.
   * `afterLock` runs while the transaction holds the Chat and has stored nothing.
   */
  const deliver = (
    source: Run,
    chatId: string,
    content: NewChatMessageContent,
    afterLock?: () => Promise<void>,
  ) =>
    fx.db(async (tx) => {
      const chats = new ChatsRepository(tx);
      const chat = await chats.lock(chatId, fx.userId);
      const sender = await chats.findById(source.chatId, fx.userId);

      if (!chat || !sender) throw new Error('A Chat was not found.');

      await afterLock?.();

      return service(MessageRunService).admit(tx, {
        chat,
        sender,
        source,
        ...content,
      });
    });

  /** What a first `write` of `source` to `chat://<chatId>` commits. */
  const write = (
    source: Run,
    chatId: string,
    body = 'Review round 3',
    afterLock?: () => Promise<void>,
  ) =>
    deliver(
      source,
      chatId,
      { kind: 'written', body, writeBack: false },
      afterLock,
    );

  /** A worker takes the Run: the context that its tools then get. */
  async function claim(run: Run, from?: WorkerHarness): Promise<ToolContext> {
    const { chatId } = run;

    const claimed = await service(RunExecutionService, from).claimRun({
      runId: run.id,
      chatId,
      userId: fx.userId,
    });

    if (!('nativeDeliverySequence' in claimed))
      throw new Error(`Run ${run.id} was not claimed.`);

    return toolContext(run, claimed);
  }

  /** The context of the tools of the Run that a worker executes in the Chat. */
  async function liveContext(chatId: string): Promise<ToolContext> {
    const run = await latestRun(chatId);

    const started = (await fx.events(run.id)).findLast(
      ({ eventType }) => eventType === 'run.started',
    );

    if (run.activeAttemptId === null || !started)
      throw new Error(`No worker executes Run ${run.id}.`);

    return toolContext(run, {
      attemptId: run.activeAttemptId,
      nativeDeliverySequence: started.sequence,
      permissionMode: run.permissionMode,
    });
  }

  const toolContext = (
    run: Run,
    attempt: Pick<
      ToolContext,
      'attemptId' | 'nativeDeliverySequence' | 'permissionMode'
    >,
  ): ToolContext => ({
    userId: fx.userId,
    chatId: run.chatId,
    runId: run.id,
    attemptId: attempt.attemptId,
    nativeDeliverySequence: attempt.nativeDeliverySequence,
    permissionMode: attempt.permissionMode,
    configuredCredentials: [],
    ownerDb: bindOwnerRunner(fx.harness.tenantDb, fx.userId),
  });

  /** The pending items of the Chat of `run` reach it at a step boundary. */
  async function boundary(run: Run): Promise<Run> {
    const { attemptId = '' } = await claim(run);
    await fx.db((tx) =>
      deliverPendingSteering(tx, {
        run: { runId: run.id, userId: run.userId },
        attemptId,
        models: [],
        deadWorkerAfterSeconds: 60,
      }),
    );

    return requireRun(run.id);
  }

  /** A steer of the owner that reaches the live Run. */
  async function ownerSteer(run: Run): Promise<Run> {
    await fx.storeItems(run.chatId, ['do this'], 'steer');

    return boundary(run);
  }

  /** One `write` call of a claimed Run, through the tool and the worker's writer. */
  const callWrite = async (
    context: ToolContext,
    path: string,
    input: {
      content?: string;
      replace?: boolean;
      toolCallId?: string;
      from?: WorkerHarness;
    } = {},
  ) => {
    const {
      toolCallId = randomUUID(),
      content = 'Review round 3',
      replace,
      from,
    } = input;

    return nativeWriteTool.execute(
      {
        ...context,
        toolCallId,
        writeChatMessage: service(ChatMessageWriter, from).write,
      },
      { path, content, ...(replace !== undefined && { replace }) },
    );
  };

  /** The deletion and the fork of a Chat, through the service of the API. */
  const chatsService = () =>
    new ChatsService(
      fx.harness.tenantDb,
      noopReindexDispatch(),
      noopEmbedDispatch(),
      noopQueryEmbedder(),
      { archive: vi.fn() },
    );

  /** The withdrawal of a pending item, through the service of the API. */
  const withdraw = (chatId: string, itemId: string, userId = fx.userId) =>
    new ChatDeliveriesService(
      fx.harness.tenantDb,
      fx.harness.models,
      service(InstanceConfigService),
      fx.harness.dispatch,
      service(RunWaitService),
      { withdraw: () => Promise.reject(new Error('unused')) },
    ).withdraw(chatId, itemId, userId);

  /** Wait until `count` other transactions wait for the lock of a Chat. */
  const chatLockWaiter = (count = 1) =>
    waitFor(
      async () => {
        const waiting = await fx.harness.db.execute(sql`
          SELECT 1 FROM pg_stat_activity
          WHERE wait_event_type = 'Lock' AND datname = current_database()
            AND query LIKE 'select %from "chats"%for update%'`);

        return waiting.length >= count ? true : undefined;
      },
      10_000,
      'a transaction to wait for the lock of the Chat',
    );

  async function followUp(source: Run, action: FollowUpAction): Promise<Run> {
    if (source.messageId === null) throw new Error('The Run has no message.');

    const { harness } = fx;

    const admitted = await new FollowUpAdmissionService(
      harness.tenantDb,
      harness.models,
      service(InstanceConfigService),
      harness.dispatch,
    ).admitFollowUpRun({
      chatId: source.chatId,
      userId: fx.userId,
      userMessageId: source.messageId,
      request: { action, permissionMode: 'default' },
    });

    return requireRun(admitted.runId);
  }

  /** The `/compact` of the owner on an idle Chat, which starts a compaction Run. */
  async function compact(
    chatId: string,
    permissionMode: PermissionMode = 'default',
  ): Promise<Run> {
    const { harness } = fx;

    await new ChatCommandsService(
      harness.tenantDb,
      { regenerate: () => Promise.reject(new Error('unused')) },
      service(ModelsService),
      service(InstanceConfigService),
      harness.dispatch,
      service(RunWaitService),
    ).execute({
      chatId,
      userId: fx.userId,
      command: { name: 'compact', argument: '' },
      rawText: '/compact',
      parts: [{ type: 'text' }],
      messageId: randomUUID(),
      permissionMode,
    });

    return latestRun(chatId);
  }

  async function requireRun(runId: string): Promise<Run> {
    const run = await fx.run(runId);

    if (!run) throw new Error(`Run ${runId} was not found.`);

    return run;
  }

  /** End a Run through the settlement transaction of a worker. */
  async function settle(
    run: Run,
    status: TerminalRunStatus,
    options: { emptyMonitorTrigger?: true } = {},
  ): Promise<Run> {
    await service(RunExecutionService).settleTerminalRun({
      userId: fx.userId,
      runId: run.id,
      status,
      ...options,
    });

    return requireRun(run.id);
  }

  /** The reply an attempt left before its Run ended, which a Continue resumes. */
  async function storePartialReply(
    run: Run,
    parts: Array<unknown> = [{ type: 'text', text: 'partial' }],
  ): Promise<void> {
    if (run.messageId === null) throw new Error('The Run has no message.');

    const inReplyTo = run.messageId;

    await fx.db((tx) =>
      new MessagesRepository(tx).create({
        chatId: run.chatId,
        role: 'assistant',
        senderUserId: null,
        inReplyTo,
        parts,
        usage: { runId: run.id, status: 'error', complete: false },
      }),
    );
  }

  /** A running background job that `run` started, with the settings of that Run. */
  async function startJob(run: Run): Promise<ChatJob> {
    return fx.db(async (tx) => {
      const seq = await new ArtifactsRepository(tx).nextSeq(
        run.chatId,
        fx.userId,
      );

      if (seq === undefined) throw new Error('The Chat cannot store a job.');

      return new ChatJobsRepository(tx).insert(
        newChatJob({
          chatId: run.chatId,
          ownerUserId: fx.userId,
          seq,
          runId: run.id,
          settings: {
            selector: run.selector,
            permissionMode: run.permissionMode,
            origin: run.origin,
          },
        }),
      );
    });
  }

  const settleJob = (
    job: ChatJob,
    settlement: JobSettlement = { state: 'succeeded', result: { exitCode: 0 } },
  ) =>
    settleBashJob(
      fx.harness.tenantDb,
      job,
      { output: null, settlement },
      {
        maxBytes: 65_536,
        hostFiles: false,
        noticeRuns: service(JobNoticeRunService),
        wake: service(RunWaitService),
      },
    );

  /** The items of a Chat that no Run took, in their order. */
  const pendingIds = async (chatId: string) =>
    (
      await fx.db((tx) =>
        new ChatDeliveriesRepository(tx).listPending(chatId, fx.userId),
      )
    ).map(({ id }) => id);

  /** The count of a write chain; a chain without a row counts zero. */
  const chainCount = (chainId: string) =>
    fx.db(async (tx) => {
      const [row] = await tx
        .select({ count: writeChains.count })
        .from(writeChains)
        .where(eq(writeChains.id, chainId));

      return row?.count ?? 0;
    });

  const setChainCount = (chainId: string, count: number) =>
    fx.db((tx) =>
      tx
        .insert(writeChains)
        .values({ id: chainId, ownerUserId: fx.userId, count }),
    );

  /** The jobs that name the end of `run`, in any state. */
  const replyJobs = (run: Pick<Run, 'id'>) =>
    fx.harness.db.execute(sql`
      SELECT id, data->>'runId' AS "runId", data->>'userId' AS "userId"
      FROM ${sql.identifier(fx.harness.queueSchema)}.job
      WHERE name = ${CHAT_MESSAGE_REPLIES_QUEUE.name}
        AND data->>'runId' = ${run.id}`);

  /**
   * Wait until no job of an ended Run is open and none of the `live` Runs of
   * the owner remains. One statement reads both, because the end of a Run and
   * its job, and a job and the Run it starts, commit together.
   */
  const noneOpen = (live: SQL) =>
    waitFor(
      async () => {
        const open = await fx.db((tx) =>
          tx.execute(sql`
            SELECT id::text FROM runs
            WHERE user_id = ${fx.userId} AND finished_at IS NULL AND ${live}
            UNION ALL
            SELECT id::text FROM ${sql.identifier(fx.harness.queueSchema)}.job
            WHERE name = ${CHAT_MESSAGE_REPLIES_QUEUE.name}
              AND state IN ('created', 'retry', 'active')`),
        );

        return open.length === 0 ? true : undefined;
      },
      40_000,
      'each Run and each reply job to end',
    );

  /** Wait until the workers have nothing left to do for the owner. */
  const quiescent = () => noneOpen(sql`true`);

  // What a Run of one case owes must not start a Run during the next case.
  // Other Runs can stay live, because a case can leave one undispatched.
  afterEach(async () => {
    if ((options.runsConcurrency ?? null) === null) return;

    await noneOpen(sql`id IN (
      SELECT run_id FROM chat_deliveries
      WHERE message_kind IN ('relay', 'failure'))`);
  });

  return {
    fx,
    service,
    createChat,
    chatOf,
    runsOf,
    latestRun,
    send,
    sourceRun,
    deliver,
    write,
    claim,
    liveContext,
    boundary,
    ownerSteer,
    callWrite,
    chatsService,
    withdraw,
    chatLockWaiter,
    followUp,
    compact,
    requireRun,
    settle,
    storePartialReply,
    startJob,
    settleJob,
    pendingIds,
    chainCount,
    setChainCount,
    replyJobs,
    quiescent,
  };
}
