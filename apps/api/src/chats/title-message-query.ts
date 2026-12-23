import { and, desc, eq, sql } from 'drizzle-orm';

import { type Message, chats, messages } from '../db/schema';
import { type Db } from '../db/tenant-db.service';
import { messageJsonb } from './messages/message-json';

/** Hides in-flight assistant replies until their Run reaches a terminal state. */
export const notRunningReply = sql`(${messages.usage} ->> 'status') is distinct from 'running'`;
export const titleMessageRoles = sql`(${messages.role} = 'assistant' or (${messages.role} = 'user' and ${messages.senderUserId} is not null))`;

/** At least one visible text part, used by excerpt-source queries. */
export const hasVisibleText = sql`exists (select 1 from json_array_elements(${messages.parts}) as part where (${messageJsonb(sql`part`)} ->> 'type') = 'text' and (${messageJsonb(sql`part`)} ->> 'text') ~ '\\S')`;

/**
 * A lateral source over one message: `parts` without its non-text parts, and
 * `visible` with the meaning of `hasVisibleText`. `OFFSET 0` keeps the
 * subquery separate, so PostgreSQL parses each part, which can be a large tool
 * result, once for both columns. A part that `messageJsonb` cannot read stays
 * in `parts`: the caller's own text check decides on it.
 */
export const excerptSource = sql`(select json_agg(part.value order by part.ordinality) filter (where coalesce(part.body ->> 'type', 'text') = 'text') as parts, bool_or(part.body ->> 'type' = 'text' and part.body ->> 'text' ~ '\\S') as visible from (select value, ordinality, ${messageJsonb(sql`value`)} as body from json_array_elements(${messages.parts}) with ordinality offset 0) as part) as excerpt`;

/** Recent title input rows, newest-first and owned by the requested user. */
export async function queryLatestTitleMessages(
  db: Db,
  chatId: string,
  ownerUserId: string,
): Promise<Array<Message>> {
  const rows = await db
    .select({ messages })
    .from(messages)
    .innerJoin(chats, eq(messages.chatId, chats.id))
    .where(
      and(
        eq(messages.chatId, chatId),
        eq(chats.ownerUserId, ownerUserId),
        titleMessageRoles,
        notRunningReply,
      ),
    )
    .orderBy(desc(messages.seq))
    .limit(144);

  return rows.map((row) => row.messages);
}
