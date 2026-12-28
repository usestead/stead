/**
 * The pending items that a live Run takes: the steers and interrupts of the
 * owner, job notices, and the eligible Chat-to-Chat messages (chat-messaging).
 * Every read that decides what a Run takes uses this one predicate, so a
 * signal never announces an item that the boundary then leaves pending.
 */

import {
  and,
  eq,
  inArray,
  lte,
  notExists,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

import { chatDeliveries, type Run } from '../../db/schema';
import {
  PERMISSION_MODES_BY_AUTHORITY,
  type PermissionMode,
} from '../../db/schema/permission-mode';
import { type Db } from '../../db/tenant-db.service';

/** What decides the items of a Run. The mode is the stored one of its row. */
export type BoundaryRun = Pick<
  Run,
  'chatId' | 'userId' | 'kind' | 'permissionMode'
>;

/** An item that a step boundary of `run` takes, among its pending items. */
export function boundaryItem(db: Db, run: BoundaryRun): SQL | undefined {
  return or(
    and(
      eq(chatDeliveries.producer, 'owner'),
      inArray(chatDeliveries.mode, ['steer', 'interrupt']),
    ),
    and(eq(chatDeliveries.producer, 'job'), eq(chatDeliveries.mode, 'notice')),
    eligibleChatItem(db, run),
  );
}

/**
 * A Chat-to-Chat message that cannot raise authority: `run` is no compaction
 * Run, and neither this message nor an older pending one comes from a Run with
 * a lower mode. A source mode that is missing or unknown counts as lower.
 */
export function eligibleChatItem(db: Db, run: BoundaryRun): SQL | undefined {
  if (run.kind === 'compaction') return sql`false`;

  const upTo = alias(chatDeliveries, 'up_to');
  const sourceMode = sql<PermissionMode>`${upTo.settings}->>'permissionMode'`;

  return and(
    eq(chatDeliveries.producer, 'chat'),
    notExists(
      db
        .select({ id: upTo.id })
        .from(upTo)
        .where(
          and(
            eq(upTo.chatId, run.chatId),
            eq(upTo.ownerUserId, run.userId),
            eq(upTo.producer, 'chat'),
            eq(upTo.state, 'pending'),
            lte(upTo.position, chatDeliveries.position),
            sql`(${inArray(sourceMode, modesNotBelow(run.permissionMode))}) is not true`,
          ),
        ),
    ),
  );
}

function modesNotBelow(mode: PermissionMode): Array<PermissionMode> {
  return PERMISSION_MODES_BY_AUTHORITY.slice(
    PERMISSION_MODES_BY_AUTHORITY.indexOf(mode),
  );
}
