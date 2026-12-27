/**
 * The turn that a written message started (chat-messaging D5): the Run that it
 * started and the follow-up Runs of that Run, until the next message of the
 * owner in the recipient Chat.
 */

import { and, eq, gt, inArray, lte, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

import { formatChatLocator } from '../../chats/chat-locator';
import { ChatMessageDeliveriesRepository } from '../../chats/chat-message-deliveries.repository';
import {
  messages,
  runEvents,
  runs,
  type ChatDelivery,
  type Run,
} from '../../db/schema';
import { type Db } from '../../db/tenant-db.service';
import { RunsRepository } from '../runs-repository';

export type WrittenTurn = {
  /** The written message that started the turn. */
  readonly message: ChatDelivery;
  /** The Runs of the turn, from the given one back to the first. */
  readonly runIds: ReadonlyArray<string>;
};

/** The turn of a written message that `run` belongs to, if there is one. */
export async function writtenTurnOf(
  tx: Db,
  run: Run,
): Promise<WrittenTurn | undefined> {
  // A Run that an owner send starts costs no query.
  if (run.origin === 'owner' && run.sourceRunId === null) return undefined;

  const repository = new RunsRepository(tx);
  const runIds = [run.id];
  let first = run;

  while (first.sourceRunId !== null) {
    const source = await repository.findById(first.sourceRunId, run.userId);

    if (!source) return undefined;

    runIds.push(source.id);
    first = source;
  }

  const message = await new ChatMessageDeliveriesRepository(
    tx,
  ).findWrittenStart(first);

  if (!message || (await ownerSentBetween(tx, first, run))) return undefined;

  return { message, runIds };
}

/**
 * Whether a message that `run` writes to the Chat `recipientId` is a write back
 * (chat-messaging): a written message from that Chat started or joined the Run,
 * or it started the turn that a follow-up Run continues.
 */
export async function isWriteBack(
  tx: Db,
  run: Run,
  recipientId: string,
): Promise<boolean> {
  const reached = await new ChatMessageDeliveriesRepository(tx).hasWrittenFrom(
    run,
    recipientId,
  );

  if (reached) return true;

  const turn = await writtenTurnOf(tx, run);

  return turn?.message.senderRef === recipientId;
}

/**
 * Whether the owner sent a message after the one that `first` started on, up to
 * the one that `run` started on. A message that reached `run` itself is later,
 * so it does not end the turn for `run`.
 */
async function ownerSentBetween(
  tx: Db,
  first: Run,
  run: Run,
): Promise<boolean> {
  const sent = await tx
    .select({ id: messages.id })
    .from(messages)
    .where(
      and(
        eq(messages.chatId, run.chatId),
        eq(messages.senderUserId, run.userId),
        gt(messages.seq, startSeq(tx, first)),
        lte(messages.seq, startSeq(tx, run)),
      ),
    )
    .limit(1);

  return sent.length > 0;
}

/**
 * Whether a Run of the turn wrote to the Chat `chatId`, by the result that each
 * accepted write leaves on its Run. It outlives the Chat that got the message.
 */
export async function turnWroteTo(
  tx: Db,
  turn: WrittenTurn,
  { chatId, ownerUserId }: { chatId: string; ownerUserId: string },
): Promise<boolean> {
  const wrote = await tx
    .select({ sequence: runEvents.sequence })
    .from(runEvents)
    .innerJoin(runs, eq(runs.id, runEvents.runId))
    .where(
      and(
        eq(runs.userId, ownerUserId),
        inArray(runEvents.runId, [...turn.runIds]),
        eq(runEvents.eventType, 'native.result'),
        sql`${runEvents.payload}->'result'->>'status' = 'success'`,
        sql`${runEvents.payload}->'result'->>'path' = ${formatChatLocator(chatId)}`,
      ),
    )
    .limit(1);

  return wrote.length > 0;
}

/**
 * The sequence of the message that a Run started on. It is read from
 * `run.created`, because `runs.message_id` moves at each delivery.
 */
function startSeq(tx: Db, { id, chatId, userId }: Run): SQL {
  const start = alias(messages, 'start');

  const query = tx
    .select({ seq: start.seq })
    .from(start)
    .innerJoin(
      runEvents,
      sql`${start.id}::text = ${runEvents.payload}->>'messageId'`,
    )
    .innerJoin(runs, eq(runs.id, runEvents.runId))
    .where(
      and(
        eq(start.chatId, chatId),
        eq(runs.userId, userId),
        eq(runEvents.runId, id),
        eq(runEvents.eventType, 'run.created'),
      ),
    );

  return sql`(${query})`;
}
