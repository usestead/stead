import {
  and,
  asc,
  count,
  desc,
  eq,
  inArray,
  isNotNull,
  sql,
  type SQL,
} from 'drizzle-orm';
import { type Message, chats, messages } from '../../db/schema';
import { type Db } from '../../db/tenant-db.service';
import { eligibleMessagePredicate } from '../message-eligibility';
import { hasVisibleText } from '../title-message-query';

/**
 * One message per owned Chat: per-chat top-1 LATERAL, so
 * `messages_chat_seq_unique_idx` walks each Chat in `order` and stops at the
 * first message that matches, instead of reading every message of the Chats.
 */
async function findFirstPerOwnedChat(
  db: Db,
  chatIds: ReadonlyArray<string>,
  ownerUserId: string,
  first: { readonly match: SQL | undefined; readonly order: SQL },
): Promise<Array<Message>> {
  if (chatIds.length === 0) return [];

  const owned = db
    .select({ id: chats.id })
    .from(chats)
    .where(
      and(eq(chats.ownerUserId, ownerUserId), inArray(chats.id, [...chatIds])),
    )
    .as('owned');

  const source = db
    .select()
    .from(messages)
    .where(and(eq(messages.chatId, owned.id), first.match))
    .orderBy(first.order)
    .limit(1)
    .as('source');

  const rows = await db
    .select()
    .from(owned)
    .innerJoinLateral(source, sql`true`);

  return rows.map((row) => row.source);
}

/** Latest immutable assistant excerpt source for a bounded owned Chat set. */
export function findLatestAssistantPerOwnedChat(
  db: Db,
  chatIds: ReadonlyArray<string>,
  ownerUserId: string,
): Promise<Array<Message>> {
  return findFirstPerOwnedChat(db, chatIds, ownerUserId, {
    match: and(
      eq(messages.role, 'assistant'),
      eligibleMessagePredicate('messages'),
      hasVisibleText,
    ),
    order: desc(messages.seq),
  });
}

/** Earliest owner-authored user message per Chat: the opening excerpt source. */
export function findEarliestUserMessagePerChat(
  db: Db,
  chatIds: ReadonlyArray<string>,
  ownerUserId: string,
): Promise<Array<Message>> {
  return findFirstPerOwnedChat(db, chatIds, ownerUserId, {
    match: and(eq(messages.role, 'user'), isNotNull(messages.senderUserId)),
    order: asc(messages.seq),
  });
}

/** Count immutable evidence messages for a bounded set of owned Chats. */
export async function countEligiblePerOwnedChat(
  db: Db,
  chatIds: ReadonlyArray<string>,
  ownerUserId: string,
): Promise<Map<string, number>> {
  if (chatIds.length === 0) return new Map();

  const rows = await db
    .select({ chatId: messages.chatId, value: count() })
    .from(messages)
    .innerJoin(chats, eq(messages.chatId, chats.id))
    .where(
      and(
        eq(chats.ownerUserId, ownerUserId),
        inArray(messages.chatId, [...chatIds]),
        eligibleMessagePredicate('messages'),
      ),
    )
    .groupBy(messages.chatId);

  return new Map(rows.map(({ chatId, value }) => [chatId, value]));
}
