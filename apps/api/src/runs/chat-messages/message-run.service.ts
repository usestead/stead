/**
 * The Run that a Chat-to-Chat message starts in its recipient Chat
 * (chat-messaging): on a Chat with no live Run, on the host message that
 * carries the oldest pending message. The caller owns the transaction and
 * holds the lock of the recipient Chat, so the item, the host message, the
 * Run, and its queue job commit together.
 */

import { Inject, Injectable, Logger } from '@nestjs/common';

import { ChatDeliveriesRepository } from '../../chats/chat-deliveries.repository';
import {
  ChatMessageDeliveriesRepository,
  type NewChatMessageContent,
} from '../../chats/chat-message-deliveries.repository';
import { ChatsRepository } from '../../chats/chats-repository';
import { type Chat, type ChatDelivery, type Run } from '../../db/schema';
import { pgErrorCode } from '../../db/pg-error';
import { type PermissionMode } from '../../db/schema/permission-mode';
import { type Db } from '../../db/tenant-db.service';
import {
  InstanceConfigService,
  type InstanceConfigReader,
} from '../../instance-config/instance-config.service';
import { type ResolvedSendSettings } from '../../models/models.service';
import { JobNoticeRunService } from '../job-notice-run.service';
import { signalEligibleMessage } from '../live-run-signal';
import { isRetryableRunTransactionError } from '../run-transaction';
import { RunWaitService } from '../run-wait.service';
import { RunsRepository } from '../runs-repository';
import { latestOwnerMode, messageRunMode } from './message-run-mode';

type SentMessage = NewChatMessageContent & {
  /** The recipient Chat, as its lock returned it. */
  readonly chat: Chat;
  readonly sender: Pick<Chat, 'id' | 'title'>;
  /** The Run that wrote the message, or whose end it reports. */
  readonly source: Pick<Run, 'id' | 'permissionMode' | 'writeChainId'>;
};

/**
 * What becomes of a stored message (chat-messaging): it started a Run, the live
 * Run takes it at a step boundary, or it waits for a later Run.
 */
export type MessageDelivery = 'started' | 'steered' | 'queued';

export type AdmittedMessage = {
  /** The stored item: `delivered` when it started the Run, else `pending`. */
  readonly item: ChatDelivery;
  /** The Run that started, on this message or on an older one. */
  readonly startedRunId: string | undefined;
  /**
   * The state after the start. Undefined when the message had to start a Run
   * and the Chat has no mode or no settings for one.
   */
  readonly delivery: MessageDelivery | undefined;
};

@Injectable()
export class MessageRunService {
  private readonly logger = new Logger(MessageRunService.name);

  constructor(
    @Inject(JobNoticeRunService)
    private readonly hostRuns: Pick<
      JobNoticeRunService,
      'createHostRun' | 'resolveStoredRunSettings' | 'dispatchHostRun'
    >,
    @Inject(InstanceConfigService)
    private readonly instanceConfig: InstanceConfigReader,
    @Inject(RunWaitService)
    private readonly runWait: Pick<RunWaitService, 'wakeForChatInTransaction'>,
  ) {}

  /**
   * Store a message of any kind. Then start a Run if the Chat can take one. A
   * message that did not start it is for the Run that is live now, also when an
   * older message just started that Run: signal it if it can take the message.
   */
  async admit(tx: Db, message: SentMessage): Promise<AdmittedMessage> {
    const { chat, sender, source, ...content } = message;

    const item = await new ChatMessageDeliveriesRepository(tx).insertPending({
      chatId: chat.id,
      ownerUserId: chat.ownerUserId,
      senderChatId: sender.id,
      title: sender.title,
      sourceRun: source,
      ...content,
    });

    const started = await this.startOldest(tx, chat);

    const startedRunId = started?.runId ?? undefined;

    if (started?.id === item.id)
      return { item: started, startedRunId, delivery: 'started' };

    return {
      item,
      startedRunId,
      delivery: await this.pendingDelivery(tx, item),
    };
  }

  /** Signal the live Run for a message that stays pending, and name its state. */
  private async pendingDelivery(
    tx: Db,
    { id, chatId, ownerUserId }: ChatDelivery,
  ): Promise<MessageDelivery | undefined> {
    const taken = await signalEligibleMessage(
      tx,
      { chatId, userId: ownerUserId },
      this.runWait,
      id,
    );

    if (taken !== undefined) return taken ? 'steered' : 'queued';

    const oldest = await new ChatMessageDeliveriesRepository(
      tx,
    ).lockFirstPending(chatId, ownerUserId);

    return oldest?.id === id ? undefined : 'queued';
  }

  /**
   * Start a Run on the oldest pending message in the transaction that completed
   * a Run of the Chat. The start has its own savepoint: a failure leaves the
   * message pending and the completed Run with its reply. An error that a new
   * transaction can resolve goes to the caller, which runs the whole again.
   */
  async startAfterCompletion(
    tx: Db,
    owner: { chatId: string; ownerUserId: string },
  ): Promise<void> {
    try {
      await tx.transaction(async (savepoint) => {
        const chat = await new ChatsRepository(savepoint).lock(
          owner.chatId,
          owner.ownerUserId,
        );

        if (chat) await this.startOldest(savepoint, chat);
      });
    } catch (error) {
      if (isRetryableRunTransactionError(error)) throw error;

      this.logger.error(
        `Could not start a Run for a pending Chat-to-Chat message: ${failureKind(error)}`,
      );
    }
  }

  /**
   * Start a Run on the oldest pending message, and return that message as
   * delivered. Nothing starts on an archived Chat, beside a live Run (a stuck
   * one included), or while the oldest message has no mode or no settings to
   * start with; that message then holds the later ones.
   */
  async startOldest(tx: Db, chat: Chat): Promise<ChatDelivery | undefined> {
    if (chat.archivedAt !== null) return undefined;

    const owner = { chatId: chat.id, ownerUserId: chat.ownerUserId };

    const oldest = await new ChatMessageDeliveriesRepository(
      tx,
    ).lockFirstPending(owner.chatId, owner.ownerUserId);

    // Two check constraints guarantee the fields: `chat_deliveries_monitor_settings`
    // the settings, and `chat_deliveries_chat_message` the write chain.
    if (!oldest?.settings || oldest.writeChainId === null) return undefined;

    const live = await new RunsRepository(tx).findActiveByChatId(
      owner.chatId,
      owner.ownerUserId,
    );

    if (live) return undefined;

    const resolved = await this.resolveSettings(
      tx,
      chat,
      oldest.settings.permissionMode,
    );

    if (!resolved) return undefined;

    const run = await this.hostRuns.createHostRun(tx, owner, resolved, {
      origin: 'agent',
      writeChainId: oldest.writeChainId,
    });

    const deliveries = new ChatDeliveriesRepository(tx);
    const target = { messageId: run.userMessage.id, runId: run.runId };

    // Notices that could start no Run of their own go with this one.
    await deliveries.deliverPendingJobNotices(
      owner.chatId,
      owner.ownerUserId,
      target,
    );

    const delivered = await deliveries.markDelivered(
      oldest.id,
      owner.ownerUserId,
      target,
    );

    await this.hostRuns.dispatchHostRun(tx, run);

    return delivered;
  }

  /**
   * The recipient Chat's current model and effort, under the lower of the mode
   * of the source Run and the owner-accepted mode at the start of the Run.
   */
  private async resolveSettings(
    tx: Db,
    chat: Chat,
    source: PermissionMode,
  ): Promise<ResolvedSendSettings | undefined> {
    const accepted = await latestOwnerMode(tx, {
      chatId: chat.id,
      ownerUserId: chat.ownerUserId,
    });

    if (accepted === undefined) return undefined;

    const mode = messageRunMode(
      source,
      accepted,
      this.instanceConfig.config.tools.permissionModes,
    );

    return mode === undefined
      ? undefined
      : this.hostRuns.resolveStoredRunSettings(
          mode,
          chat.modelSelection,
          await new ChatsRepository(tx).transactionNow(),
        );
  }
}

/** The SQLSTATE or the class of an error: its text can hold the body. */
export function failureKind(error: unknown): string {
  return (
    pgErrorCode(error) ?? (error instanceof Error ? error.name : 'unknown')
  );
}
