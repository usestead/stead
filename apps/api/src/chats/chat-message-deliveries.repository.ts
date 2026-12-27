/**
 * ChatMessageDeliveriesRepository: the pending items of Chat-to-Chat messages
 * (chat-messaging). Every query filters by the recipient Chat and its owner,
 * as defense-in-depth beside the forced RLS policy of `chat_deliveries`.
 */

import { and, asc, eq, inArray, or } from 'drizzle-orm';

import { storableText } from '../common/storable-json';

import { chatDeliveries, type ChatDelivery, type Run } from '../db/schema';
import { type PermissionMode } from '../db/schema/permission-mode';
import { type Db } from '../db/tenant-db.service';
import {
  holdsChatMessageItem,
  type ChatMessageContent,
} from './chat-message-item';
import { MessagesRepository } from './chats-repository';
import {
  eligibleChatItem,
  type BoundaryRun,
} from './deliveries/boundary-items';
import { startedItsRun } from './deliveries/undispatched-items';

/**
 * The content of a message to store. A fallback relay and a failure notice also
 * name the written message that they answer, by its delivery id.
 */
export type NewChatMessageContent =
  | Extract<ChatMessageContent, { kind: 'written' }>
  | ChatMessageAnswer;

/** A fallback relay or a failure notice. */
export type ChatMessageAnswer = Exclude<
  ChatMessageContent,
  { kind: 'written' }
> & { readonly answersDeliveryId: string };

export type NewChatMessage = NewChatMessageContent & {
  /** The recipient Chat. */
  chatId: string;
  ownerUserId: string;
  senderChatId: string;
  /** The title of the sender Chat at the write; null for a Chat without one. */
  title: string | null;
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

function contentColumns(
  content: NewChatMessageContent,
): Partial<typeof chatDeliveries.$inferInsert> {
  const { kind } = content;

  if (kind === 'failure') {
    const { answersDeliveryId, endedRunStatus } = content;

    return { messageKind: kind, answersDeliveryId, endedRunStatus };
  }

  // A model can write U+0000 or a lone surrogate, which Postgres rejects.
  const messageBody = storableText(content.body);

  if (kind === 'written')
    return { messageKind: kind, messageBody, writeBack: content.writeBack };

  const { answersDeliveryId, replySeq } = content;

  return { messageKind: kind, messageBody, answersDeliveryId, replySeq };
}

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
        messageTitle: message.title,
        ...contentColumns(message),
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

  /** Whether `run` can take the pending message `itemId`, or any without an id. */
  async hasEligible(run: BoundaryRun, itemId?: string): Promise<boolean> {
    const found = await this.db
      .select({ id: chatDeliveries.id })
      .from(chatDeliveries)
      .where(
        and(
          eq(chatDeliveries.chatId, run.chatId),
          eq(chatDeliveries.ownerUserId, run.userId),
          eq(chatDeliveries.state, 'pending'),
          itemId === undefined ? undefined : eq(chatDeliveries.id, itemId),
          eligibleChatItem(this.db, run),
        ),
      )
      .limit(1);

    return found.length > 0;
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
   * Carry the messages of a received message that no request sent to `to`, when
   * the turn moves there. The lookup is by the message and not by the Run, as
   * for the author of the items, because a follow-up Run can hold the message
   * of an earlier Run. Each item keeps its Run, which tells if it started one.
   */
  async moveUnsent(
    chat: { readonly chatId: string; readonly userId: string },
    from: string,
    to: string,
  ): Promise<void> {
    const received = await new MessagesRepository(this.db).findById(
      chat.chatId,
      chat.userId,
      from,
    );

    if (!received || holdsChatMessageItem(received.parts)) return;

    await this.db
      .update(chatDeliveries)
      .set({ deliveredMessageId: to, updatedAt: new Date() })
      .where(
        and(
          eq(chatDeliveries.chatId, chat.chatId),
          eq(chatDeliveries.ownerUserId, chat.userId),
          eq(chatDeliveries.producer, 'chat'),
          eq(chatDeliveries.state, 'delivered'),
          eq(chatDeliveries.deliveredMessageId, from),
        ),
      );
  }

  /** The written message that started `run`; undefined when none did. */
  async findWrittenStart(
    run: Pick<Run, 'id' | 'chatId' | 'userId'>,
  ): Promise<ChatDelivery | undefined> {
    const [item] = await this.db
      .select()
      .from(chatDeliveries)
      .where(
        and(
          eq(chatDeliveries.chatId, run.chatId),
          eq(chatDeliveries.ownerUserId, run.userId),
          eq(chatDeliveries.messageKind, 'written'),
          eq(chatDeliveries.runId, run.id),
          startedItsRun(this.db, run.userId),
        ),
      );

    return item;
  }

  /** Whether a written message from the Chat `senderChatId` started or joined `run`. */
  async hasWrittenFrom(
    run: Pick<Run, 'id' | 'chatId' | 'userId'>,
    senderChatId: string,
  ): Promise<boolean> {
    const found = await this.db
      .select({ id: chatDeliveries.id })
      .from(chatDeliveries)
      .where(
        and(
          eq(chatDeliveries.chatId, run.chatId),
          eq(chatDeliveries.ownerUserId, run.userId),
          eq(chatDeliveries.messageKind, 'written'),
          eq(chatDeliveries.senderRef, senderChatId),
          eq(chatDeliveries.runId, run.id),
        ),
      )
      .limit(1);

    return found.length > 0;
  }

  /**
   * Whether the Chat `chatId` already has the answer to a written message, in
   * any state: a relay or a notice of this kind, or, in place of a relay, a
   * message that a Run of the turn wrote. A withdrawal does not undo it.
   */
  async hasAnswer(
    chat: { readonly chatId: string; readonly ownerUserId: string },
    { kind, answersDeliveryId }: ChatMessageAnswer,
    turnRunIds: ReadonlyArray<string>,
  ): Promise<boolean> {
    const found = await this.db
      .select({ id: chatDeliveries.id })
      .from(chatDeliveries)
      .where(
        and(
          eq(chatDeliveries.chatId, chat.chatId),
          eq(chatDeliveries.ownerUserId, chat.ownerUserId),
          or(
            and(
              eq(chatDeliveries.answersDeliveryId, answersDeliveryId),
              eq(chatDeliveries.messageKind, kind),
            ),
            kind === 'relay'
              ? and(
                  eq(chatDeliveries.messageKind, 'written'),
                  inArray(chatDeliveries.sourceRunId, [...turnRunIds]),
                )
              : undefined,
          ),
        ),
      )
      .limit(1);

    return found.length > 0;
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
