/**
 * A `task` call of a Run (subagents D2): one transaction holds the admission of
 * the effect, the native attempt, the new Chat, its first message with the Run
 * that it starts, the charge to the write chain, and the result. A refusal
 * rolls all of it back, and recovery never creates a second subagent.
 */

import { randomUUID } from 'node:crypto';

import { Inject, Injectable, Logger } from '@nestjs/common';

import { formatChatLocator } from '../../chats/chat-locator';
import { ChatsRepository } from '../../chats/chats-repository';
import { SubagentsRepository } from '../../chats/subagents.repository';
import { failureKind } from '../../db/loggable-error';
import { type Chat, type ChatModelSelection, type Run } from '../../db/schema';
import { type Db } from '../../db/tenant-db.service';
import {
  InstanceConfigService,
  type InstanceConfigReader,
} from '../../instance-config/instance-config.service';
import {
  type ToolContext,
  type ToolErrorResult,
  type ToolResult,
} from '../../tools/types';
import { NativeFilesRepository } from '../native-files-repository';
import { retryRunTransaction } from '../run-transaction';
import { RunEventsRepository, RunsRepository } from '../runs-repository';
import { WriteChainsRepository } from '../write-chains-repository';
import { lowerMode } from './message-run-mode';
import { MessageRunService } from './message-run.service';
import { ChatMessageRefusedError, sendChatMessage } from './send-chat-message';
import { taskRefusal } from './task-refusal';

type TaskInput = { readonly title: string; readonly prompt: string };

type Spawn = TaskInput & {
  readonly context: ToolContext;
  readonly runId: string;
  readonly toolCallId: string;
  readonly subagentId: string;
};

/** Rolls the spawn back, so a refusal leaves no Chat, attempt, or charge. */
class TaskRefusedError extends Error {
  constructor(readonly result: ToolErrorResult) {
    super(result.message);
  }
}

@Injectable()
export class SubagentSpawner {
  private readonly logger = new Logger(SubagentSpawner.name);

  constructor(
    @Inject(MessageRunService)
    private readonly messageRuns: Pick<MessageRunService, 'admit'>,
    @Inject(InstanceConfigService)
    private readonly instanceConfig: InstanceConfigReader,
  ) {}

  /** The `spawnSubagent` port of a tool context, which calls it unbound. */
  readonly spawn = async (
    context: ToolContext,
    input: TaskInput,
  ): Promise<ToolResult> => {
    const { runId, toolCallId } = context;

    if (!runId || !toolCallId) return taskRefusal('no_run');

    const spawn = {
      ...input,
      context,
      runId,
      toolCallId,
      subagentId: randomUUID(),
    };

    // Whether the last attempt decided the call, so only its commit can fail.
    let decided = false;

    try {
      return await retryRunTransaction(() => {
        decided = false;

        return context.ownerDb.run(async (tx) => {
          const result = await this.record(tx, spawn);
          decided = true;

          return result;
        });
      });
    } catch (error) {
      if (error instanceof TaskRefusedError) return error.result;

      // A failed commit can have created the subagent. The runner reports it as
      // an unknown outcome, and nothing repeats the call.
      if (decided) throw error;

      this.logger.error(`Could not create a subagent: ${failureKind(error)}`);

      return taskRefusal('not_created');
    }
  };

  /**
   * The locks are taken in the order source Chat, source Run, write chain, as
   * a `bash` call of the same step takes the first two. The lock of the Chat
   * also makes two calls of one step count each other's subagent.
   */
  private async record(tx: Db, spawn: Spawn): Promise<ToolResult> {
    const { context, runId, toolCallId, title } = spawn;
    const { userId } = context;
    const path = formatChatLocator(spawn.subagentId);
    const creator = await new ChatsRepository(tx).lock(context.chatId, userId);

    if (!creator) return refuse(taskRefusal('no_run'));

    const settled = await new NativeFilesRepository(tx).begin({
      runId,
      userId,
      fence: { bound: false },
      deliverySequence: context.nativeDeliverySequence,
      attemptId: context.attemptId,
      toolCallId,
      operation: 'write',
      path,
    });

    if (settled) return settled;

    await this.create(tx, spawn, creator);

    const result = {
      status: 'success' as const,
      operation: 'task',
      path,
      title,
    };

    await new RunEventsRepository(tx).append(runId, 'native.result', {
      toolCallId,
      result,
    });

    return result;
  }

  private async create(tx: Db, spawn: Spawn, creator: Chat): Promise<void> {
    const { context, runId, toolCallId, subagentId, title, prompt } = spawn;
    // Read under the lock of the Run: an owner steer moves it to a new chain.
    const run = await new RunsRepository(tx).findById(runId, context.userId);

    if (!run || run.chatId !== creator.id) return refuse(taskRefusal('no_run'));

    const live = await this.admitted(tx, creator);

    // A worker can run the Run with a lower mode than the stored one.
    const permissionMode = lowerMode(
      run.permissionMode,
      context.permissionMode ?? run.permissionMode,
    );

    const chat = await new SubagentsRepository(tx).create(creator, {
      id: subagentId,
      title,
      modelSelection: this.selectionFor(creator),
      spawnedByRunId: runId,
      spawnedByToolCallId: toolCallId,
      spawnPermissionMode: permissionMode,
    });

    await this.sendTask(tx, chat, { ...run, permissionMode }, prompt);
    await this.assertAnswersFit(tx, run, live + 1);
  }

  /** The live subagents of a Chat that may create one more. */
  private async admitted(tx: Db, creator: Chat): Promise<number> {
    if (creator.spawnedByRunId !== null) return refuse(taskRefusal('nested'));

    // The result could not come back.
    if (creator.archivedAt !== null) return refuse(taskRefusal('archived'));

    const limit = this.instanceConfig.config.runs.maxLiveSubagents;

    const live = await new SubagentsRepository(tx).countLive(
      creator.id,
      creator.ownerUserId,
    );

    if (limit !== null && live >= limit)
      return refuse(taskRefusal('live_limit', limit));

    return live;
  }

  /**
   * Each live subagent owes one answer, which the same chain is charged for. A
   * spawn that takes the last place would lose a result that it promised.
   */
  private async assertAnswersFit(
    tx: Db,
    run: Run,
    answers: number,
  ): Promise<void> {
    const limit = this.instanceConfig.config.runs.maxWritesPerChain;

    if (limit === null) return;

    const count = await new WriteChainsRepository(tx).count(
      run.writeChainId,
      run.userId,
    );

    if (count + answers > limit)
      return refuse(taskRefusal('limit_reached', limit));
  }

  /** The operator's selector for subagents, else the creator's own choice. */
  private selectionFor(creator: Chat): ChatModelSelection | null {
    const selector = this.instanceConfig.config.defaults.subagentSelector;

    if (selector !== null) return { revision: 1, selector, effort: null };

    const { modelSelection } = creator;

    return (
      modelSelection && {
        revision: 1,
        selector: modelSelection.selector,
        effort: modelSelection.effort,
      }
    );
  }

  private async sendTask(
    tx: Db,
    chat: Chat,
    source: Run,
    body: string,
  ): Promise<void> {
    const { messageRuns, instanceConfig } = this;

    try {
      await sendChatMessage(
        tx,
        { messageRuns, instanceConfig },
        { chat, source, content: { kind: 'written', body, writeBack: false } },
      );
    } catch (error) {
      if (!(error instanceof ChatMessageRefusedError)) throw error;

      const { refusal } = error;

      return refuse(
        refusal.reason === 'limit_reached'
          ? taskRefusal('limit_reached', refusal.limit)
          : taskRefusal('cannot_start'),
      );
    }
  }
}

function refuse(result: ToolErrorResult): never {
  throw new TaskRefusedError(result);
}
