import { Inject, Injectable, Logger } from '@nestjs/common';

import { ChatsRepository } from '../chats/chats-repository';
import { type Run } from '../db/schema';
import { failureKind } from '../db/loggable-error';
import { TenantDbService, type Db } from '../db/tenant-db.service';
import { InstanceConfigService } from '../instance-config/instance-config.service';
import {
  QUEUE,
  type EnqueueOptions,
  type JobState,
  type Queue,
} from '../queue/queue';
import { writtenTurnOf } from './chat-messages/written-turn';
import { finalizeRunReply } from './run-reply-finalizer';
import {
  CHAT_MESSAGE_REPLIES_QUEUE,
  RUNS_QUEUE,
  runsQueueDefinition,
  TELEGRAM_REPLIES_QUEUE,
  type RunJob,
} from './run-queues';
import { RunEventsRepository, RunsRepository } from './runs-repository';
import { RunEnqueueCollisionError } from './errors/run-enqueue-collision-error';

/** The chat send path's view of the publish side: enqueue a committed run,
 *  read that run's job state (#268), and enqueue what a stuck Run owes. */
export type RunDispatcher = Pick<
  RunDispatchService,
  'dispatch' | 'jobState' | 'enqueueMessageReplyInSavepoint'
>;

/**
 * RunDispatchService (#48/#50) — the publish side of run execution: the queue
 * declaration and the fail-the-run-on-enqueue-failure contract. Owns every
 * queue-facing detail so callers (the chat loop) know nothing about queue
 * names or payload shapes — dispatching a run is one call.
 */
@Injectable()
export class RunDispatchService {
  private readonly logger = new Logger(RunDispatchService.name);

  constructor(
    @Inject(QUEUE)
    private readonly queue: Queue,
    private readonly instanceConfig: InstanceConfigService,
    private readonly tenantDb: TenantDbService,
  ) {}

  /**
   * Enqueue a committed run for execution, NAMED BY THE RUN'S OWN ID.
   *
   * Enqueue is NOT transactional with the run row (#48 design constraint 1):
   * pg-boss writes through its own pool, so a crash between the committed run
   * and this call leaves a 'queued' run with no job. Single-flight admission
   * reads that job's state through `jobState` instead of guessing from the
   * run's age, which is what lets it tell "the queue can still execute this
   * run" from "this run is wedged". If that window ever matters, the stronger
   * fix is pg-boss's external-transaction `db` option (enqueue in the run
   * row's txn).
   *
   * On enqueue/bootstrap failure the run is failed in a best-effort
   * transaction (freeing the chat's single-flight slot immediately) and the
   * error is rethrown; the persisted/streamed message stays generic — raw
   * infra errors never egress to the client.
   */
  async dispatch(job: RunJob): Promise<void> {
    try {
      await this.queue.enqueue(
        runsQueueDefinition(this.instanceConfig.config),
        job,
        { id: job.runId },
      );
    } catch (error) {
      this.logger.error(
        `Failed to enqueue run ${job.runId}`,
        error instanceof Error ? error.stack : String(error),
      );
      await this.failUnqueuedRun(job);
      throw error;
    }
  }

  /**
   * Fail a Run that never reached the queue, with its reply and its event in
   * one transaction. It dispatched no attempt, so no reply changes and no Chat
   * touch or reindex follows.
   */
  private async failUnqueuedRun(job: RunJob): Promise<void> {
    const message = 'Could not queue the run for execution.';

    await this.tenantDb.runAs(job.userId, async (tx) => {
      const failed = await new RunsRepository(tx).markFinished(
        job.runId,
        job.userId,
        'failed',
        { error: { message } },
      );

      if (!failed) return;

      await finalizeRunReply(tx, {
        run: failed,
        status: 'failed',
        models: this.instanceConfig.config.models,
      });
      await new RunEventsRepository(tx).append(job.runId, 'run.failed', {
        status: 'failed',
        message,
      });

      await this.enqueueMessageReplyInSavepoint(tx, failed);
    });
  }

  /**
   * Enqueue the job that sends what the end of `run` owes to the Chat that
   * wrote first (chat-messaging D5), in the transaction that ended the Run. Its
   * id is the Run id, so one ended Run has one job. A Run that answers no
   * written message has none, and a Run that an owner send starts costs no
   * query. The worker decides what goes out, a Stop included. A Run in a Chat
   * that the owner last used from Telegram also owes its replies there.
   */
  async enqueueMessageReply(tx: Db, run: Run): Promise<void> {
    if (run.status === 'cancelled') return;

    await this.enqueueTelegramReply(tx, run);

    if (!(await writtenTurnOf(tx, run))) return;

    await this.queue.enqueue(
      CHAT_MESSAGE_REPLIES_QUEUE,
      { runId: run.id, userId: run.userId },
      { tx, id: run.id },
    );
  }

  private async enqueueTelegramReply(tx: Db, run: Run): Promise<void> {
    if (
      this.instanceConfig.config.channels.telegram === undefined ||
      run.kind === 'compaction'
    )
      return;

    const chat = await new ChatsRepository(tx).findById(run.chatId, run.userId);

    if (chat?.ownerSurface !== 'telegram') return;

    await this.queue.enqueue(
      TELEGRAM_REPLIES_QUEUE,
      { runId: run.id, userId: run.userId, part: 0, rateLimits: 0 },
      { tx, id: run.id },
    );
  }

  /**
   * `enqueueMessageReply` for an end that must stand, because it frees a Chat
   * whose Run the queue cannot execute. Stead logs a job that the queue refuses,
   * and the other Chat then gets nothing.
   */
  async enqueueMessageReplyInSavepoint(tx: Db, run: Run): Promise<void> {
    try {
      await tx.transaction((savepoint) =>
        this.enqueueMessageReply(savepoint, run),
      );
    } catch (error) {
      this.logger.error(
        `Could not enqueue the reply that Run ${run.id} owes to another Chat: ${failureKind(error)}`,
      );
    }
  }

  /**
   * Enqueue a run through the caller's transaction. Unlike dispatch(), failures
   * propagate without changing the Run so the owning transaction can roll back.
   */
  async enqueueInTransaction(
    tx: Db,
    job: RunJob,
    options?: Omit<EnqueueOptions, 'tx'>,
  ): Promise<void> {
    const id = options?.id ?? job.runId;

    const result = await this.queue.enqueue(
      runsQueueDefinition(this.instanceConfig.config),
      job,
      { ...options, id, tx },
    );

    if (result === null) {
      throw new RunEnqueueCollisionError(job.runId, id);
    }
  }

  /**
   * The state of the job this run is named by, for single-flight admission:
   * `queued`/`retrying`/`active` mean the queue can still execute it, and
   * `absent`/`completed`/`failed`/`cancelled` mean it cannot. The payload is
   * never read — the caller only ever learns whether the queue can act.
   */
  jobState(runId: string): Promise<JobState> {
    return this.queue.jobState(RUNS_QUEUE, runId);
  }
}
