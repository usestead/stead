/**
 * The Run that a Chat-to-Chat message starts in its recipient Chat
 * (chat-messaging): on a Chat with no live Run, on the host message that
 * carries the oldest pending message. The caller owns the transaction and
 * holds the lock of the recipient Chat, so the item, the host message, the
 * Run, and its queue job commit together.
 */

import { Inject, Injectable } from '@nestjs/common';

import { ChatDeliveriesRepository } from '../../chats/chat-deliveries.repository';
import { ChatMessageDeliveriesRepository } from '../../chats/chat-message-deliveries.repository';
import { ChatsRepository } from '../../chats/chats-repository';
import { type Chat, type ChatDelivery, type Run } from '../../db/schema';
import { type PermissionMode } from '../../db/schema/permission-mode';
import { type Db } from '../../db/tenant-db.service';
import {
  InstanceConfigService,
  type InstanceConfigReader,
} from '../../instance-config/instance-config.service';
import { type ResolvedSendSettings } from '../../models/models.service';
import { JobNoticeRunService } from '../job-notice-run.service';
import { RunsRepository } from '../runs-repository';
import { latestOwnerMode, messageRunMode } from './message-run-mode';

type WrittenMessage = {
  /** The recipient Chat, as its lock returned it. */
  readonly chat: Chat;
  readonly sender: Pick<Chat, 'id' | 'title'>;
  /** The Run that wrote the message. */
  readonly source: Pick<Run, 'id' | 'permissionMode' | 'writeChainId'>;
  readonly body: string;
};

export type AdmittedMessage = {
  /** The stored item: `delivered` when it started the Run, else `pending`. */
  readonly item: ChatDelivery;
  /** The Run that started, on this message or on an older one. */
  readonly startedRunId: string | undefined;
};

@Injectable()
export class MessageRunService {
  constructor(
    @Inject(JobNoticeRunService)
    private readonly hostRuns: Pick<
      JobNoticeRunService,
      'createHostRun' | 'resolveStoredRunSettings' | 'dispatchHostRun'
    >,
    @Inject(InstanceConfigService)
    private readonly instanceConfig: InstanceConfigReader,
  ) {}

  /** Store a written message, and start a Run if the Chat can take one. */
  async admit(tx: Db, message: WrittenMessage): Promise<AdmittedMessage> {
    const { chat, sender } = message;

    const item = await new ChatMessageDeliveriesRepository(tx).insertPending({
      chatId: chat.id,
      ownerUserId: chat.ownerUserId,
      senderChatId: sender.id,
      kind: 'written',
      title: sender.title,
      body: message.body,
      sourceRun: message.source,
    });

    const started = await this.startOldest(tx, chat);

    return {
      item: started?.id === item.id ? started : item,
      startedRunId: started?.runId ?? undefined,
    };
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

    // The check constraint of a `chat` item guarantees both fields.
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
