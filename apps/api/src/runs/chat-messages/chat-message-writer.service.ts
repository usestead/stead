/**
 * A `write` of a Run to another Chat of the same owner (chat-messaging). One
 * transaction holds the admission of the effect, the native attempt, the
 * message with the Run that it starts, the charge to the write chain, and the
 * result.
 */

import { Inject, Injectable, Logger } from '@nestjs/common';

import { failureKind } from '../../db/loggable-error';
import { type ChatLocator, parseChatLocator } from '../../chats/chat-locator';
import { ChatsRepository } from '../../chats/chats-repository';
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
import {
  chatNotFound,
  chatWriteRefusal,
  writeChainLimitReached,
} from './chat-write-refusal';
import { lowerMode } from './message-run-mode';
import { MessageRunService, type MessageDelivery } from './message-run.service';
import {
  ChatMessageRefusedError,
  sendChatMessage,
  type ChatMessageRefusal,
} from './send-chat-message';
import { isWriteBack } from './written-turn';

type ChatWriteInput = {
  readonly path: string;
  readonly content: string;
  readonly replace?: boolean;
};

type ChatWrite = {
  readonly context: ToolContext;
  readonly runId: string;
  readonly toolCallId: string;
  readonly recipientId: string;
  /** The canonical locator of the recipient Chat. */
  readonly path: string;
  readonly body: string;
};

/** Rolls the write back, so a refusal leaves no attempt, item, charge, or Run. */
class ChatWriteRefusedError extends Error {
  constructor(readonly result: ToolErrorResult) {
    super(result.message);
  }
}

@Injectable()
export class ChatMessageWriter {
  private readonly logger = new Logger(ChatMessageWriter.name);

  constructor(
    @Inject(MessageRunService)
    private readonly messageRuns: Pick<MessageRunService, 'admit'>,
    @Inject(InstanceConfigService)
    private readonly instanceConfig: InstanceConfigReader,
  ) {}

  /** The `writeChatMessage` port of a tool context, which calls it unbound. */
  readonly write = async (
    context: ToolContext,
    input: ChatWriteInput,
  ): Promise<ToolResult> => {
    const write = parseWrite(context, input);

    if ('status' in write) return write;

    // Whether the last attempt decided the call, so only its commit can fail.
    let decided = false;

    try {
      return await retryRunTransaction(() => {
        decided = false;

        return context.ownerDb.run(async (tx) => {
          const result = await this.send(tx, write);
          decided = true;

          return result;
        });
      });
    } catch (error) {
      if (error instanceof ChatWriteRefusedError) return error.result;

      if (error instanceof ChatMessageRefusedError)
        return refusalResult(error.refusal);

      // A failed commit can have sent the message. The runner reports it as an
      // unknown outcome, and nothing repeats the write.
      if (decided) throw error;

      this.logger.error(
        `Could not send a Chat-to-Chat message: ${failureKind(error)}`,
      );

      return chatWriteRefusal('not_sent');
    }
  };

  /** The locks are taken in the order source Run, recipient Chat, write chain. */
  private async send(tx: Db, write: ChatWrite): Promise<ToolResult> {
    const { context, runId, toolCallId, path } = write;

    const settled = await new NativeFilesRepository(tx).begin({
      runId,
      userId: context.userId,
      fence: { bound: false },
      deliverySequence: context.nativeDeliverySequence,
      attemptId: context.attemptId,
      toolCallId,
      operation: 'write',
      path,
    });

    if (settled) return settled;

    const delivery = await this.deliver(tx, write);

    const result = {
      status: 'success' as const,
      operation: 'write',
      path,
      delivery,
    };

    await new RunEventsRepository(tx).append(runId, 'native.result', {
      toolCallId,
      result,
    });

    return result;
  }

  private async deliver(
    tx: Db,
    { context, runId, recipientId, body }: ChatWrite,
  ): Promise<MessageDelivery> {
    const { userId } = context;
    // Read under the lock of the Run: an owner steer moves it to a new chain.
    const source = await new RunsRepository(tx).findById(runId, userId);

    if (!source) return refuse(chatWriteRefusal('no_run'));

    if (source.chatId === recipientId)
      return refuse(chatWriteRefusal('own_chat'));

    const chat = await new ChatsRepository(tx).lock(recipientId, userId);

    if (!chat) return refuse(chatNotFound());

    const { messageRuns, instanceConfig } = this;

    return sendChatMessage(
      tx,
      { messageRuns, instanceConfig },
      {
        chat,
        source: {
          id: runId,
          chatId: source.chatId,
          // A worker can run the Run with a lower mode than the stored one.
          permissionMode: lowerMode(
            source.permissionMode,
            context.permissionMode ?? source.permissionMode,
          ),
          writeChainId: source.writeChainId,
        },
        content: {
          kind: 'written',
          body,
          writeBack: await isWriteBack(tx, source, recipientId),
        },
      },
    );
  }
}

/** The checks that need no datastore. */
function parseWrite(
  context: ToolContext,
  input: ChatWriteInput,
): ChatWrite | ToolErrorResult {
  const recipient = parseRecipient(input.path);

  if (recipient?.kind !== 'index' || recipient.selector !== undefined)
    return chatWriteRefusal('invalid_locator');

  if (input.replace === true) return chatWriteRefusal('replace');

  if (input.content === '') return chatWriteRefusal('empty_content');

  const { runId, toolCallId } = context;

  if (!runId || !toolCallId) return chatWriteRefusal('no_run');

  return {
    context,
    runId,
    toolCallId,
    recipientId: recipient.chatId,
    path: recipient.locator,
    body: input.content,
  };
}

function parseRecipient(path: string): ChatLocator | undefined {
  try {
    return parseChatLocator(path);
  } catch {
    return undefined;
  }
}

function refusalResult(refusal: ChatMessageRefusal): ToolErrorResult {
  return refusal.reason === 'limit_reached'
    ? writeChainLimitReached(refusal.limit)
    : chatWriteRefusal(refusal.reason);
}

function refuse(result: ToolErrorResult): never {
  throw new ChatWriteRefusedError(result);
}
