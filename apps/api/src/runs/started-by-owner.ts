import {
  and,
  eq,
  exists,
  isNotNull,
  not,
  or,
  sql,
  type SQL,
  type SQLWrapper,
} from 'drizzle-orm';

import { chats, messages, runEvents, runs, type Run } from '../db/schema';
import { type Db } from '../db/tenant-db.service';

/**
 * Whether a row of `runs` is one that an owner send, an owner follow-up, or an
 * owner `/compact` started. The origin alone does not say it: a Run that a
 * monitor starts has the origin `owner` too, on a host message. The message is
 * read from `run.created`, because `runs.message_id` moves at each delivery.
 */
export function startedByOwner(db: Db): SQL<boolean> {
  const ownerMessage = db
    .select({ id: messages.id })
    .from(runEvents)
    .innerJoin(
      messages,
      sql`${messages.id}::text = ${runEvents.payload}->>'messageId'`,
    )
    .where(
      and(
        eq(runEvents.runId, runs.id),
        eq(runEvents.eventType, 'run.created'),
        eq(messages.chatId, runs.chatId),
        eq(messages.senderUserId, runs.userId),
      ),
    );

  const started: SQLWrapper | undefined = and(
    eq(runs.origin, 'owner'),
    or(
      isNotNull(runs.followUpAction),
      eq(runs.kind, 'compaction'),
      exists(ownerMessage),
    ),
  );

  return sql<boolean>`(${started})`;
}

/** Whether a Run is work of a subagent that the owner did not start. */
export async function isDelegatedRun(
  db: Db,
  { id, userId }: Pick<Run, 'id' | 'userId'>,
): Promise<boolean> {
  const [row] = await db
    .select({ id: runs.id })
    .from(runs)
    .innerJoin(chats, eq(runs.chatId, chats.id))
    .where(
      and(
        eq(runs.id, id),
        eq(runs.userId, userId),
        isNotNull(chats.spawnedByChatId),
        not(startedByOwner(db)),
      ),
    );

  return row !== undefined;
}
