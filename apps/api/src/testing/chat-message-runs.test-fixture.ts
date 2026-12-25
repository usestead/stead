/**
 * The owner acts, job settlements, and Run ends that the suites of
 * message-started Runs share (chat-messaging), on the production services of a
 * worker harness. By default the harness consumes no Run, so each Run stays in
 * the state the test gives it. No tool writes to a Chat in this layer, so a
 * message enters through `MessageRunService.admit`, which that tool will call.
 * Imported by `*.integration.test.ts` files only.
 */

import { randomUUID } from 'node:crypto';

import { eq, sql } from 'drizzle-orm';

import { ChatLoopService } from '../chats/admission/chat-loop.service';
import { ChatDeliveriesRepository } from '../chats/chat-deliveries.repository';
import { ChatsRepository, MessagesRepository } from '../chats/chats-repository';
import { ChatCommandsService } from '../chats/commands/chat-commands.service';
import { ChatDeliveriesService } from '../chats/deliveries/chat-deliveries.service';
import { FollowUpAdmissionService } from '../chats/follow-up/follow-up-admission.service';
import {
  writeChains,
  type Chat,
  type ChatJob,
  type FollowUpAction,
  type Run,
} from '../db/schema';
import { type PermissionMode } from '../db/schema/permission-mode';
import { InstanceConfigService } from '../instance-config/instance-config.service';
import { settleBashJob } from '../jobs/bash-registry/bash-job-store';
import {
  ChatJobsRepository,
  type JobSettlement,
} from '../jobs/chat-jobs.repository';
import { MediaService } from '../media/media.service';
import { ModelsService } from '../models/models.service';
import { MessageRunService } from '../runs/chat-messages/message-run.service';
import { JobNoticeRunService } from '../runs/job-notice-run.service';
import { RunExecutionService } from '../runs/run-execution.service';
import { type TerminalRunStatus } from '../runs/run-status';
import { RunWaitService } from '../runs/run-wait.service';
import { RunsRepository } from '../runs/runs-repository';
import { ArtifactsRepository } from '../tools/artifacts';
import { newChatJob } from './chat-job-rows';
import { waitFor } from './support';
import {
  useSegmentsFixture,
  type SegmentFixtureOptions,
} from './run-segments.test-fixture';

export function useChatMessageRunsFixture(
  label: string,
  options: SegmentFixtureOptions = {},
) {
  const fx = useSegmentsFixture(label, {
    runsConcurrency: null,
    permissionModes: ['default', 'read-only', 'bypass'],
    ...options,
  });

  const service = <T>(type: new (...args: Array<never>) => T): T =>
    fx.harness.moduleRef.get<T>(type, { strict: false });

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

  async function latestRun(chatId: string): Promise<Run> {
    const latest = await fx.db((tx) =>
      new RunsRepository(tx).findLatestByChatId(chatId, fx.userId),
    );

    if (!latest) throw new Error(`Chat ${chatId} has no Run.`);

    return latest;
  }

  /** A message the owner sends, through the admission service of the API. */
  async function send(
    chatId: string,
    options: {
      permissionMode?: PermissionMode;
      delivery?: 'queue';
      messageId?: string;
    } = {},
  ): Promise<Run> {
    const { harness } = fx;

    const loop = new ChatLoopService(
      harness.tenantDb,
      harness.models,
      service(InstanceConfigService),
      { createUiMessageStreamResponse: () => new Response() },
      harness.dispatch,
      new MediaService(harness.tenantDb),
      service(RunWaitService),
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
   * What a `write` of `source` to `chat://<chatId>` commits. `afterLock` runs
   * while the transaction holds the Chat and has stored nothing.
   */
  const write = (
    source: Run,
    chatId: string,
    body = 'Review round 3',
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
        body,
      });
    });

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

  /** Wait until another transaction waits for the lock of a Chat. */
  const chatLockWaiter = () =>
    waitFor(
      async () => {
        const waiting = await fx.harness.db.execute(sql`
          SELECT 1 FROM pg_stat_activity
          WHERE wait_event_type = 'Lock' AND datname = current_database()
            AND query LIKE 'select %from "chats"%for update%'`);

        return waiting.length > 0 ? true : undefined;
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
  async function storePartialReply(run: Run): Promise<void> {
    if (run.messageId === null) throw new Error('The Run has no message.');

    const inReplyTo = run.messageId;

    await fx.db((tx) =>
      new MessagesRepository(tx).create({
        chatId: run.chatId,
        role: 'assistant',
        senderUserId: null,
        inReplyTo,
        parts: [{ type: 'text', text: 'partial' }],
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

  return {
    fx,
    service,
    createChat,
    chatOf,
    runsOf,
    latestRun,
    send,
    sourceRun,
    write,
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
  };
}
