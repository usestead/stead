import { and, eq, isNull } from 'drizzle-orm';
import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { isRecord } from '@workspace/runtime-safety';

import { ChatDeliveriesRepository } from '../chats/chat-deliveries.repository';
import { ChatsRepository, MessagesRepository } from '../chats/chats-repository';
import { toRunUserMessage } from '../chats/chat-message-parts';
import { createRunForMessage, runSelectionFields } from '../chats/run-creation';
import { storeSelectionUpdate } from '../chats/selection-update';
import {
  type ChatDelivery,
  type ChatJob,
  runs,
  type Run,
  type ChatModelSelection,
} from '../db/schema';
import { type PermissionMode } from '../db/schema/permission-mode';
import { type Db } from '../db/tenant-db.service';
import {
  InstanceConfigService,
  type InstanceConfigReader,
} from '../instance-config/instance-config.service';
import {
  ModelsService,
  type ModelSelectionValidator,
  type ResolvedSendSettings,
} from '../models/models.service';
import { tryResolveItemRunSettings } from './queue-promotion';
import { type RunJob } from './run-queues';
import { RunDispatchService } from './run-dispatch.service';
import { eventsSinceLatestDelivery } from './run-segment-queries';
import { RunsRepository } from './runs-repository';
import { RunWaitService } from './run-wait.service';
import { WriteChainsRepository } from './write-chains-repository';
import { type RunUserMessage } from './run-execution.service';
import {
  couldBeUndispatchedMonitorWake,
  isMonitorOnlyTrigger,
} from './job-notices/monitor-batch-store';

type ChatOwner = Pick<ChatJob, 'chatId' | 'ownerUserId'>;

type HostRunStart = {
  readonly origin: Run['origin'];
  readonly writeChainId?: string | undefined;
  /** What the host message holds from its creation, by the id of its Run. */
  readonly parts?: (runId: string) => Array<unknown>;
};

@Injectable()
export class JobNoticeRunService {
  constructor(
    @Inject(ModelsService)
    private readonly models: ModelSelectionValidator,
    @Inject(InstanceConfigService)
    private readonly instanceConfig: InstanceConfigReader,
    @Inject(RunDispatchService)
    private readonly dispatch: Pick<RunDispatchService, 'enqueueInTransaction'>,
    @Inject(RunWaitService)
    private readonly runWait: Pick<RunWaitService, 'wakeForChatInTransaction'>,
  ) {}

  async startAfterRunCompletion(tx: Db, owner: ChatOwner): Promise<void> {
    const chats = new ChatsRepository(tx);
    const chat = await chats.lock(owner.chatId, owner.ownerUserId);

    if (chat === undefined || chat.archivedAt !== null) return;

    const deliveries = new ChatDeliveriesRepository(tx);

    // Only a notice that could start a Run on settlement starts one here; a
    // cancelled or lost job's notice waits for the owner's next turn.
    const pending = await deliveries.listPendingViews(
      owner.chatId,
      owner.ownerUserId,
    );

    if (!pending.some(({ job }) => job !== null && startsNoticeRun(job))) {
      return;
    }

    await this.startNoticeRunForIdleChat(tx, {
      owner,
      deliveries,
      runs: new RunsRepository(tx),
      stored: chat.modelSelection,
      now: await chats.transactionNow(),
    });
  }

  async startOnSettlement(tx: Db, job: ChatJob): Promise<void> {
    const waitingRunWoken = await this.runWait.wakeForChatInTransaction(tx, {
      chatId: job.chatId,
      userId: job.ownerUserId,
      jobId: job.id,
      kind: 'settlement',
    });

    if (waitingRunWoken || !startsNoticeRun(job)) return;

    const chats = new ChatsRepository(tx);
    const chat = await chats.lock(job.chatId, job.ownerUserId);

    if (chat === undefined || chat.archivedAt !== null) return;

    const deliveries = new ChatDeliveriesRepository(tx);

    const runs = new RunsRepository(tx);

    const activeRun = await runs.findActiveByChatId(
      job.chatId,
      job.ownerUserId,
    );

    if (activeRun !== undefined) {
      await this.attachToQueuedHostRun(tx, job, activeRun, deliveries);

      return;
    }

    await this.startNoticeRunForIdleChat(tx, {
      owner: job,
      deliveries,
      runs,
      stored: chat.modelSelection,
      now: await chats.transactionNow(),
    });
  }

  /** An undispatched monitor wake must not block independent settlement. */
  private async startNoticeRunForIdleChat(
    tx: Db,
    context: {
      owner: ChatOwner;
      deliveries: ChatDeliveriesRepository;
      runs: RunsRepository;
      stored: ChatModelSelection | null;
      now: Date;
    },
  ): Promise<void> {
    const { owner, deliveries, runs, stored, now } = context;

    const latestRun = await runs.findLatestByChatId(
      owner.chatId,
      owner.ownerUserId,
    );

    if (
      latestRun?.status !== 'completed' &&
      !(await endedBeforeMonitorDispatch(tx, owner, latestRun))
    )
      return;

    const first = await deliveries.lockFirstPendingJobNotice(
      owner.chatId,
      owner.ownerUserId,
    );

    if (first === undefined) return;

    await this.startHostRun(tx, { owner, first, deliveries, stored, now });
  }

  private async attachToQueuedHostRun(
    tx: Db,
    job: ChatJob,
    activeRun: Run,
    deliveries: ChatDeliveriesRepository,
  ): Promise<void> {
    if (
      activeRun.status !== 'queued' ||
      activeRun.followUpAction !== null ||
      activeRun.cancelRequestedAt !== null
    )
      return;

    const queuedRun = await lockQueuedHostRun(
      tx,
      activeRun.id,
      job.ownerUserId,
    );

    if (queuedRun?.messageId == null) return;

    const trigger = await new MessagesRepository(tx).findById(
      job.chatId,
      job.ownerUserId,
      queuedRun.messageId,
    );

    if (
      trigger === undefined ||
      trigger.role !== 'user' ||
      trigger.senderUserId !== null
    )
      return;

    const pointer = { messageId: trigger.id, runId: queuedRun.id };

    // Until progress is admitted, the monitor wake cannot supply settings for a job notice.
    if (await isMonitorOnlyTrigger(tx, job, pointer)) return;

    await deliveries.deliverPendingJobNotices(
      job.chatId,
      job.ownerUserId,
      pointer,
    );
  }

  private async startHostRun(
    tx: Db,
    context: {
      owner: ChatOwner;
      first: ChatDelivery;
      deliveries: ChatDeliveriesRepository;
      stored: ChatModelSelection | null;
      now: Date;
    },
  ): Promise<void> {
    const { owner, first, deliveries, stored, now } = context;

    if (first.settings === null) return;

    const resolved = tryResolveItemRunSettings({
      models: this.models,
      enabledPermissionModes: this.instanceConfig.config.tools.permissionModes,
      settings: first.settings,
      stored,
      // Outside a hold, a notice's recorded effort is named and validated.
      // Under a hold, the hold's effort supersedes the recorded effort.
      effortPolicy: 'preferred',
      now,
    });

    if (resolved === undefined) return;

    const runJob = await this.createHostRun(tx, owner, resolved, {
      origin: first.settings.origin ?? 'owner',
      writeChainId: await jobWriteChain(tx, first),
    });

    await deliveries.deliverPendingJobNotices(owner.chatId, owner.ownerUserId, {
      messageId: runJob.userMessage.id,
      runId: runJob.runId,
    });

    await this.dispatch.enqueueInTransaction(tx, runJob);
  }

  /** The settings of a host Run on the Chat's stored model and effort. */
  resolveStoredRunSettings(
    permissionMode: PermissionMode,
    stored: ChatModelSelection | null,
    now: Date,
  ) {
    return tryResolveItemRunSettings({
      models: this.models,
      enabledPermissionModes: this.instanceConfig.config.tools.permissionModes,
      settings: { permissionMode },
      stored,
      now,
    });
  }

  dispatchHostRun(tx: Db, run: RunJob) {
    return this.dispatch.enqueueInTransaction(tx, run);
  }

  async createHostRun(
    tx: Db,
    owner: ChatOwner,
    resolved: ResolvedSendSettings,
    { parts, ...start }: HostRunStart,
  ): Promise<RunJob & { userMessage: RunUserMessage }> {
    // Both derived starters keep the Owner's choice and clear any dropped hold.
    await storeSelectionUpdate(
      new ChatsRepository(tx),
      { id: owner.chatId, ownerUserId: owner.ownerUserId },
      resolved,
    );

    const targetRunId = randomUUID();

    const message = await new MessagesRepository(tx).create({
      id: randomUUID(),
      chatId: owner.chatId,
      role: 'user',
      senderUserId: null,
      parts: parts?.(targetRunId) ?? [],
    });

    const { run } = await createRunForMessage(
      tx,
      {
        userId: owner.ownerUserId,
        chatId: owner.chatId,
        ...runSelectionFields(resolved),
        ...start,
        targetRunId,
      },
      message,
    );

    return {
      runId: run.id,
      chatId: owner.chatId,
      userId: owner.ownerUserId,
      modelId: resolved.modelId,
      userMessage: toRunUserMessage(message),
    };
  }
}

async function endedBeforeMonitorDispatch(
  tx: Db,
  scope: ChatOwner,
  run: Run | undefined,
): Promise<boolean> {
  if (!run || !couldBeUndispatchedMonitorWake(run) || run.messageId === null)
    return false;

  const { delivered, events } = await eventsSinceLatestDelivery(
    tx,
    run.id,
    run.userId,
    {
      eventTypes: ['model.requested'],
      limit: 1,
    },
  );

  if (events.length > 0) return false;

  if (delivered !== undefined)
    return (
      isRecord(delivered.payload) &&
      delivered.payload['monitorOnly'] === true &&
      delivered.payload['messageId'] === run.messageId
    );

  return (
    run.turnToolAvailability === null &&
    isMonitorOnlyTrigger(tx, scope, {
      runId: run.id,
      messageId: run.messageId,
    })
  );
}

/** A settled job whose notice may start a host Run on an idle Chat
 *  (background-jobs: a cancelled or lost job starts no Run). */
const RUN_STARTING_JOB_STATES: ReadonlyArray<ChatJob['state']> = [
  'succeeded',
  'failed',
  'timed_out',
];

function startsNoticeRun(job: Pick<ChatJob, 'state'>): boolean {
  return RUN_STARTING_JOB_STATES.includes(job.state);
}

/** A job-notice Run joins the write chain of the Run that started its job. */
async function jobWriteChain(
  tx: Db,
  { senderRef, ownerUserId }: ChatDelivery,
): Promise<string | undefined> {
  return senderRef === null
    ? undefined
    : new WriteChainsRepository(tx).findByJob(senderRef, ownerUserId);
}

async function lockQueuedHostRun(
  tx: Db,
  runId: string,
  ownerUserId: string,
): Promise<Run | undefined> {
  const rows = await tx
    .select()
    .from(runs)
    .where(
      and(
        eq(runs.id, runId),
        eq(runs.userId, ownerUserId),
        eq(runs.status, 'queued'),
        isNull(runs.followUpAction),
        isNull(runs.cancelRequestedAt),
      ),
    )
    .for('update');

  return rows[0];
}
