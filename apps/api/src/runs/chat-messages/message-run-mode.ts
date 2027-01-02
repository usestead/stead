/**
 * The permission mode of a Run that no owner send started (chat-messaging):
 * what the owner last accepted in the Chat, and what a Chat-to-Chat message
 * may take of it.
 */

import { and, desc, eq, isNotNull, or, sql } from 'drizzle-orm';

import { chats, messages, runEvents, runs } from '../../db/schema';
import {
  PERMISSION_MODES_BY_AUTHORITY,
  type PermissionMode,
} from '../../db/schema/permission-mode';
import { type Db } from '../../db/tenant-db.service';

/**
 * The owner-accepted mode of a Chat: the mode of its latest Run that an owner
 * send, an owner follow-up, or an owner `/compact` started. A Run that a host
 * message started never changes it. A subagent with no such Run has the mode of
 * the Run that created it (subagents D3): the owner accepted that Run. Undefined
 * for any other Chat with no such Run.
 */
export async function latestOwnerMode(
  tx: Db,
  { chatId, ownerUserId }: { chatId: string; ownerUserId: string },
): Promise<PermissionMode | undefined> {
  const [selected] = await tx
    .select({ mode: runs.permissionMode })
    .from(runs)
    .leftJoin(
      runEvents,
      and(eq(runEvents.runId, runs.id), eq(runEvents.eventType, 'run.created')),
    )
    .leftJoin(
      messages,
      and(
        eq(messages.chatId, chatId),
        sql`${messages.id}::text = ${runEvents.payload}->>'messageId'`,
      ),
    )
    .where(
      and(
        eq(runs.chatId, chatId),
        eq(runs.userId, ownerUserId),
        eq(runs.origin, 'owner'),
        or(
          eq(messages.senderUserId, ownerUserId),
          isNotNull(runs.followUpAction),
          eq(runs.kind, 'compaction'),
        ),
      ),
    )
    .orderBy(desc(runs.createdAt), desc(runs.id))
    .limit(1);

  if (selected) return selected.mode;

  const [spawned] = await tx
    .select({ mode: chats.spawnPermissionMode })
    .from(chats)
    .where(and(eq(chats.id, chatId), eq(chats.ownerUserId, ownerUserId)));

  return spawned?.mode ?? undefined;
}

/** The mode with less authority. */
export function lowerMode(
  a: PermissionMode,
  b: PermissionMode,
): PermissionMode {
  return authorityOf(a) < authorityOf(b) ? a : b;
}

function authorityOf(mode: PermissionMode): number {
  return PERMISSION_MODES_BY_AUTHORITY.indexOf(mode);
}

/**
 * The mode of a message-started Run: the lower of the mode of the source Run
 * and the owner-accepted mode of the recipient Chat, then the highest enabled
 * mode that is not above it. Undefined when the operator enables no such mode.
 */
export function messageRunMode(
  source: PermissionMode,
  accepted: PermissionMode,
  enabled: ReadonlyArray<PermissionMode>,
): PermissionMode | undefined {
  const ceiling = authorityOf(lowerMode(source, accepted));

  return PERMISSION_MODES_BY_AUTHORITY.slice(0, ceiling + 1).findLast((mode) =>
    enabled.includes(mode),
  );
}
