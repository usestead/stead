/** What a completed Run said, for a surface that has no transcript. */

import { isRecord } from '@workspace/runtime-safety';
import { and, asc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { partsToText } from '../chats/context-builder';
import { chats, messages, type Message, type Run } from '../db/schema';
import { type Db } from '../db/tenant-db.service';
import { finalReplyOf } from './chat-messages/final-reply';

/**
 * The visible text of the final reply of `run`, after each earlier reply that
 * is an answer of its own. An owner message during an answer closes it as an
 * earlier reply. One that ends with a tool call is narration, and one that an
 * interrupt or a failover closed is a fragment.
 */
export async function repliesOf(tx: Db, run: Run): Promise<Array<string>> {
  const final = await finalReplyOf(tx, run);

  const replies = await tx
    .select({
      seq: messages.seq,
      parts: messages.parts,
      usage: messages.usage,
    })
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
    .orderBy(asc(messages.seq));

  const earlier = replies.filter(
    (reply) =>
      (final === undefined || reply.seq < final.replySeq) && isAnswer(reply),
  );

  return [
    ...earlier.map(({ parts }) => partsToText(parts)),
    ...(final === undefined ? [] : [final.body]),
  ];
}

const answerParts = z.array(z.looseObject({ type: z.string() }));

function isAnswer({ parts, usage }: Pick<Message, 'parts' | 'usage'>): boolean {
  if (!isRecord(usage) || usage['status'] !== 'completed') return false;

  const last = answerParts
    .parse(parts)
    .findLast(
      ({ type }) =>
        type === 'text' || type === 'dynamic-tool' || type.startsWith('tool-'),
    );

  return last !== undefined && partsToText([last]).trim() !== '';
}
