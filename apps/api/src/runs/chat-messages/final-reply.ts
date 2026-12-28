/** The final reply of an ended Run, as a fallback relay holds it (chat-messaging). */

import { isRecord } from '@workspace/runtime-safety';
import { and, desc, eq, getColumns, sql } from 'drizzle-orm';

import { MessagesRepository } from '../../chats/chats-repository';
import { partsToText } from '../../chats/context-builder';
import { chats, messages, type Message, type Run } from '../../db/schema';
import { type Db } from '../../db/tenant-db.service';

/**
 * The visible text of the final reply of `run` with its message sequence.
 * Undefined when the reply has no text, and when a follow-up Run took the reply
 * over: the end of that Run then sends its own.
 */
export async function finalReplyOf(
  tx: Db,
  run: Run,
): Promise<{ body: string; replySeq: number } | undefined> {
  const last =
    run.messageId === null
      ? undefined
      : await new MessagesRepository(tx).findReply(
          run.chatId,
          run.userId,
          run.messageId,
        );

  // A last segment that had nothing to say stored no reply (a monitor batch).
  const reply = last ?? (await newestReplyOf(tx, run));

  if (!reply || !isRecord(reply.usage) || reply.usage['runId'] !== run.id)
    return undefined;

  const body = partsToText(reply.parts);

  return body.trim() === '' ? undefined : { body, replySeq: reply.seq };
}

/** The newest reply that `run` wrote. */
async function newestReplyOf(tx: Db, run: Run): Promise<Message | undefined> {
  const [reply] = await tx
    .select(getColumns(messages))
    .from(messages)
    .innerJoin(chats, eq(chats.id, messages.chatId))
    .where(
      and(
        eq(messages.chatId, run.chatId),
        eq(chats.ownerUserId, run.userId),
        eq(messages.role, 'assistant'),
        sql`${messages.usage}->>'runId' = ${run.id}`,
      ),
    )
    .orderBy(desc(messages.seq))
    .limit(1);

  return reply;
}
