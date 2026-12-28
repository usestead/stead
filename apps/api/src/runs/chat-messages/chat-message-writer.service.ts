/**
 * A `write` of a Run to another Chat of the same owner (chat-messaging). One
 * transaction holds the admission of the effect, the native attempt, the
 * message with the Run that it starts, the charge to the write chain, and the
 * result.
 */

import { Inject, Injectable, Logger } from '@nestjs/common';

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
import { WriteChainsRepository } from '../write-chains-repository';
import {
  chatNotFound,
  chatWriteRefusal,
  writeChainLimitReached,
} from './chat-write-refusal';
import { latestOwnerMode, lowerMode } from './message-run-mode';
import {
  failureKind,
  MessageRunService,
  type MessageDelivery,
} from './message-run.service';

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

  async write(
    context: ToolContext,
    input: ChatWriteInput,
  ): Promise<ToolResult> {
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

      // A failed commit can have sent the message. The runner reports it as an
      // unknown outcome, and nothing repeats the write.
      if (decided) throw error;

      this.logger.error(
        `Could not send a Chat-to-Chat message: ${failureKind(error)}`,
      );

      return chatWriteRefusal('not_sent');
    }
  }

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

    const { delivery, writeChainId } = await this.admit(tx, write);

    await this.charge(tx, writeChainId, context.userId);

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

  private async admit(
    tx: Db,
    { context, runId, recipientId, body }: ChatWrite,
  ): Promise<{ delivery: MessageDelivery; writeChainId: string }> {
    const { userId } = context;
    const chats = new ChatsRepository(tx);
    // Read under the lock of the Run: an owner steer moves it to a new chain.
    const source = await new RunsRepository(tx).findById(runId, userId);

    if (!source) return refuse(chatWriteRefusal('no_run'));

    if (source.chatId === recipientId)
      return refuse(chatWriteRefusal('own_chat'));

    const chat = await chats.lock(recipientId, userId);

    if (!chat) return refuse(chatNotFound());

    if (chat.archivedAt !== null) return refuse(chatWriteRefusal('archived'));

    const accepted = await latestOwnerMode(tx, {
      chatId: chat.id,
      ownerUserId: userId,
    });

    if (accepted === undefined)
      return refuse(chatWriteRefusal('no_owner_message'));

    // Not locked: two opposite writes would each wait for the other's Chat.
    const sender = await chats.findById(source.chatId, userId);

    const { delivery } = await this.messageRuns.admit(tx, {
      chat,
      sender: { id: source.chatId, title: sender?.title ?? null },
      source: {
        id: runId,
        // A worker can run the Run with a lower mode than the stored one.
        permissionMode: lowerMode(
          source.permissionMode,
          context.permissionMode ?? source.permissionMode,
        ),
        writeChainId: source.writeChainId,
      },
      kind: 'written',
      body,
    });

    if (delivery === undefined) return refuse(chatWriteRefusal('cannot_start'));

    return { delivery, writeChainId: source.writeChainId };
  }

  private async charge(
    tx: Db,
    writeChainId: string,
    ownerUserId: string,
  ): Promise<void> {
    const limit = this.instanceConfig.config.runs.maxWritesPerChain;

    const count = await new WriteChainsRepository(tx).charge(
      writeChainId,
      ownerUserId,
      limit,
    );

    // Only a limit refuses a charge.
    if (count === undefined && limit !== null)
      refuse(writeChainLimitReached(limit));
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

function refuse(result: ToolErrorResult): never {
  throw new ChatWriteRefusedError(result);
}
