import {
  and,
  desc,
  eq,
  exists,
  not,
  notExists,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';

import { chatDeliveries, runEvents, runs, type Run } from '../../db/schema';
import { type Db } from '../../db/tenant-db.service';
import { ChatsRepository } from '../chats-repository';

/**
 * Return the job notices and the Chat-to-Chat messages of a segment that never
 * dispatched to their places in the pending order. The message that started
 * the Run stays delivered (chat-messaging).
 */
export async function returnUndispatchedItems(db: Db, run: Run): Promise<void> {
  if (run.messageId === null || (await currentSegmentDispatched(db, run))) {
    return;
  }

  const chat = await new ChatsRepository(db).lock(run.chatId, run.userId);

  if (!chat) return;

  await db
    .update(chatDeliveries)
    .set({
      state: 'pending',
      runId: null,
      deliveredMessageId: null,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(chatDeliveries.chatId, run.chatId),
        eq(chatDeliveries.ownerUserId, run.userId),
        or(
          and(
            eq(chatDeliveries.producer, 'job'),
            eq(chatDeliveries.mode, 'notice'),
          ),
          and(
            eq(chatDeliveries.producer, 'chat'),
            not(startedItsRun(db, run.userId)),
          ),
        ),
        eq(chatDeliveries.state, 'delivered'),
        eq(chatDeliveries.runId, run.id),
        eq(chatDeliveries.deliveredMessageId, run.messageId),
      ),
    );
}

/**
 * Whether a delivered Chat-to-Chat message started the Run that took it. Only
 * a message starts a Run that has the origin `agent` and holds a message that
 * no delivery of that Run names. A message that joined is in a delivery, or it
 * is in the user message that started an `owner` Run.
 */
export function startedItsRun(db: Db, ownerUserId: string): SQL {
  const itsRun = and(
    eq(runs.id, chatDeliveries.runId),
    eq(runs.userId, ownerUserId),
  );

  return sql`(${and(
    exists(
      db
        .select({ id: runs.id })
        .from(runs)
        .where(and(itsRun, eq(runs.origin, 'agent'))),
    ),
    notExists(
      db
        .select({ sequence: runEvents.sequence })
        .from(runEvents)
        .innerJoin(runs, eq(runEvents.runId, runs.id))
        .where(
          and(
            itsRun,
            eq(runEvents.eventType, 'run.delivered'),
            sql`${runEvents.payload}->'deliveryIds' @> to_jsonb(${chatDeliveries.id}::text)`,
          ),
        ),
    ),
  )})`;
}

/** Whether a model request followed the latest delivery of `run`. */
export async function currentSegmentDispatched(
  db: Db,
  run: Run,
): Promise<boolean> {
  const delivery = await db
    .select({ sequence: runEvents.sequence })
    .from(runEvents)
    .innerJoin(runs, eq(runEvents.runId, runs.id))
    .where(
      and(
        eq(runEvents.runId, run.id),
        eq(runs.userId, run.userId),
        eq(runEvents.eventType, 'run.delivered'),
      ),
    )
    .orderBy(desc(runEvents.sequence))
    .limit(1);

  const [requested] = await db
    .select({ sequence: runEvents.sequence })
    .from(runEvents)
    .innerJoin(runs, eq(runEvents.runId, runs.id))
    .where(
      and(
        eq(runEvents.runId, run.id),
        eq(runs.userId, run.userId),
        eq(runEvents.eventType, 'model.requested'),
        sql`${runEvents.sequence} > ${delivery[0]?.sequence ?? 0}`,
      ),
    )
    .limit(1);

  return requested !== undefined;
}
