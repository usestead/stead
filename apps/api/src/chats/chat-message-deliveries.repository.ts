/**
 * ChatMessageDeliveriesRepository: the pending items of Chat-to-Chat messages
 * (chat-messaging). Every query filters by the recipient Chat and its owner,
 * as defense-in-depth beside the forced RLS policy of `chat_deliveries`.
 */

import { and, asc, eq } from 'drizzle-orm';

import {
  chatDeliveries,
  type ChatDelivery,
  type ChatMessageKind,
  type Run,
} from '../db/schema';
import { type PermissionMode } from '../db/schema/permission-mode';
import { type Db } from '../db/tenant-db.service';
import {
  eligibleChatItem,
  type BoundaryRun,
} from './deliveries/boundary-items';
import {
  currentSegmentDispatched,
  startedItsRun,
} from './deliveries/undispatched-items';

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

export type DeliveredChatMessage = {
  readonly item: ChatDelivery;
  /** Whether the message started the Run that took it, or joined that Run. */
  readonly started: boolean;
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
        and(
          eq(chatDeliveries.chatId, chatId),
          eq(chatDeliveries.ownerUserId, ownerUserId),
          eq(chatDeliveries.producer, 'chat'),
          eq(chatDeliveries.state, 'pending'),
        ),
      )
      .orderBy(asc(chatDeliveries.position))
      .limit(1)
      .for('update');

    return item;
  }

  /** Attach the eligible messages to the user message that starts `run`. */
  async deliverEligible(
    run: BoundaryRun & { id: string },
    messageId: string,
  ): Promise<void> {
    await this.db
      .update(chatDeliveries)
      .set({
        state: 'delivered',
        deliveredMessageId: messageId,
        runId: run.id,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(chatDeliveries.chatId, run.chatId),
          eq(chatDeliveries.ownerUserId, run.userId),
          eq(chatDeliveries.state, 'pending'),
          eligibleChatItem(this.db, run),
        ),
      );
  }

  /**
   * Carry the messages of a segment that never dispatched to `messageId`, when
   * the Run moves to it. Only the current message of a Run authors its items,
   * so a message left behind would never reach the model or return.
   */
  async moveUndispatched(run: Run, messageId: string): Promise<void> {
    if (
      run.messageId === null ||
      (await currentSegmentDispatched(this.db, run))
    ) {
      return;
    }

    await this.db
      .update(chatDeliveries)
      .set({ deliveredMessageId: messageId, updatedAt: new Date() })
      .where(
        and(
          eq(chatDeliveries.chatId, run.chatId),
          eq(chatDeliveries.ownerUserId, run.userId),
          eq(chatDeliveries.producer, 'chat'),
          eq(chatDeliveries.state, 'delivered'),
          eq(chatDeliveries.runId, run.id),
          eq(chatDeliveries.deliveredMessageId, run.messageId),
        ),
      );
  }

  /** The messages delivered to one received message, oldest first. */
  listDeliveredFor(
    chatId: string,
    ownerUserId: string,
    messageId: string,
  ): Promise<Array<DeliveredChatMessage>> {
    return this.db
      .select({
        item: chatDeliveries,
        started: startedItsRun(this.db, ownerUserId).mapWith(Boolean),
      })
      .from(chatDeliveries)
      .where(
        and(
          eq(chatDeliveries.chatId, chatId),
          eq(chatDeliveries.ownerUserId, ownerUserId),
          eq(chatDeliveries.producer, 'chat'),
          eq(chatDeliveries.state, 'delivered'),
          eq(chatDeliveries.deliveredMessageId, messageId),
        ),
      )
      .orderBy(asc(chatDeliveries.position));
  }
}
