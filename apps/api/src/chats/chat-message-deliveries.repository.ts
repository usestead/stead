/**
 * ChatMessageDeliveriesRepository: the pending items of Chat-to-Chat messages
 * (chat-messaging). Every query filters by the recipient Chat and its owner,
 * as defense-in-depth beside the forced RLS policy of `chat_deliveries`.
 */

import { and, asc, eq, type SQL } from 'drizzle-orm';

import {
  chatDeliveries,
  type ChatDelivery,
  type ChatMessageKind,
} from '../db/schema';
import { type PermissionMode } from '../db/schema/permission-mode';
import { type Db } from '../db/tenant-db.service';

export type NewChatMessage = {
  /** The recipient Chat. */
  chatId: string;
  ownerUserId: string;
  senderChatId: string;
  kind: ChatMessageKind;
  /** The title of the sender Chat at the write; null for a Chat without one. */
  title: string | null;
  body: string;
  sourceRun: {
    id: string;
    permissionMode: PermissionMode;
    writeChainId: string;
  };
};

export class ChatMessageDeliveriesRepository {
  constructor(private readonly db: Db) {}

  async insertPending(message: NewChatMessage): Promise<ChatDelivery> {
    const { sourceRun } = message;

    const [created] = await this.db
      .insert(chatDeliveries)
      .values({
        id: crypto.randomUUID(),
        chatId: message.chatId,
        ownerUserId: message.ownerUserId,
        producer: 'chat',
        senderRef: message.senderChatId,
        mode: 'chat',
        parts: [],
        settings: { permissionMode: sourceRun.permissionMode },
        messageKind: message.kind,
        messageTitle: message.title,
        messageBody: message.body,
        sourceRunId: sourceRun.id,
        writeChainId: sourceRun.writeChainId,
      })
      .returning();

    return created;
  }

  /** The oldest pending message, locked so a withdrawal waits for its delivery. */
  async lockFirstPending(
    chatId: string,
    ownerUserId: string,
  ): Promise<ChatDelivery | undefined> {
    const [item] = await this.db
      .select()
      .from(chatDeliveries)
      .where(
        this.messagesOf(
          chatId,
          ownerUserId,
          eq(chatDeliveries.state, 'pending'),
        ),
      )
      .orderBy(asc(chatDeliveries.position))
      .limit(1)
      .for('update');

    return item;
  }

  /** The messages delivered to one received message, oldest first. */
  listDeliveredFor(
    chatId: string,
    ownerUserId: string,
    messageId: string,
  ): Promise<Array<ChatDelivery>> {
    return this.db
      .select()
      .from(chatDeliveries)
      .where(
        this.messagesOf(
          chatId,
          ownerUserId,
          eq(chatDeliveries.state, 'delivered'),
          eq(chatDeliveries.deliveredMessageId, messageId),
        ),
      )
      .orderBy(asc(chatDeliveries.position));
  }

  private messagesOf(
    chatId: string,
    ownerUserId: string,
    ...conditions: Array<SQL>
  ) {
    return and(
      eq(chatDeliveries.chatId, chatId),
      eq(chatDeliveries.ownerUserId, ownerUserId),
      eq(chatDeliveries.producer, 'chat'),
      ...conditions,
    );
  }
}
