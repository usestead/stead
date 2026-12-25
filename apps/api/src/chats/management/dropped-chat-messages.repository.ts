import { isRecord, isString } from '@workspace/runtime-safety';
import { isUUID } from 'class-validator';
import {
  and,
  asc,
  eq,
  inArray,
  isNotNull,
  isNull,
  ne,
  or,
  sql,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

import {
  messages,
  runEvents,
  runs,
  type Message,
  type Run,
  type RunEvent,
} from '../../db/schema';
import { type Db } from '../../db/tenant-db.service';
import {
  parseDroppedChatMessage,
  type DroppedChatMessage,
} from '../dropped-chat-message';

/** A message that Stead dropped, with the Run that ended and its message. */
export type DroppedChatMessageOfRun = DroppedChatMessage & {
  runId: string;
  messageId: string;
};

type HistoryWindow = ReadonlyArray<
  Pick<Message, 'id' | 'role' | 'inReplyTo' | 'usage'>
>;

/** The user messages of a window or of its replies, and the Runs that wrote
 *  those replies. */
function windowIds(window: HistoryWindow) {
  return {
    messageIds: window.flatMap(({ id, role, inReplyTo }) =>
      role === 'user' ? [id] : (inReplyTo ?? []),
    ),
    writerIds: window.flatMap(({ usage }) => {
      const runId = isRecord(usage) ? usage['runId'] : undefined;

      return isString(runId) && isUUID(runId) ? [runId] : [];
    }),
  };
}

/** The dropped message of one event row, or none for a payload of another shape. */
function toDroppedMessage({
  runId,
  messageId,
  payload,
}: Pick<Run, 'messageId'> & {
  runId: string;
  payload: RunEvent['payload'];
}): Array<DroppedChatMessageOfRun> {
  const dropped = parseDroppedChatMessage(payload);

  return dropped && messageId !== null
    ? [{ runId, messageId, ...dropped }]
    : [];
}

/** Reads the fallback relays and failure notices that Stead dropped. */
export class DroppedChatMessagesRepository {
  constructor(private readonly db: Db) {}

  /**
   * What the Runs of a history window dropped, oldest first. A Run belongs to
   * the window when it holds the message of the Run or the reply to it. When
   * that message has no reply (a monitor notice), a window with a reply that the
   * Run wrote before counts too. Two pages that split a turn thus both report
   * it. A dropped relay is left out when a later Run took over the reply that
   * it was for, as in `finalReplyOf`.
   */
  async findForWindow(
    chat: { chatId: string; ownerUserId: string },
    window: HistoryWindow,
  ): Promise<Array<DroppedChatMessageOfRun>> {
    const { messageIds, writerIds } = windowIds(window);

    if (messageIds.length === 0) return [];

    const reply = alias(messages, 'reply');

    const rows = await this.db
      .select({
        runId: runs.id,
        messageId: runs.messageId,
        payload: runEvents.payload,
      })
      .from(runs)
      .innerJoin(runEvents, eq(runEvents.runId, runs.id))
      .leftJoin(reply, eq(reply.inReplyTo, runs.messageId))
      .where(
        and(
          eq(runs.chatId, chat.chatId),
          eq(runs.userId, chat.ownerUserId),
          or(
            inArray(runs.messageId, messageIds),
            and(isNull(reply.id), inArray(runs.id, writerIds)),
          ),
          // An ordinary Run of the owner answers no Chat, so it dropped nothing.
          or(ne(runs.origin, 'owner'), isNotNull(runs.sourceRunId)),
          eq(runEvents.eventType, 'chat_message.dropped'),
          or(
            sql`${runEvents.payload}->>'kind' <> 'relay'`,
            isNull(reply.id),
            sql`${reply.usage}->>'runId' = ${runs.id}::text`,
          ),
        ),
      )
      .orderBy(asc(runEvents.sequence));

    return rows.flatMap(toDroppedMessage);
  }
}
