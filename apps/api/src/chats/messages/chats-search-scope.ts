import { sql, type SQL } from 'drizzle-orm';

import {
  eligibleMessagePredicate,
  timestamptzParam as tstz,
} from '../message-eligibility';

export type TimeRange = {
  after?: Date;
  before?: Date;
  constraint: 'required' | 'preferred';
};

export type SearchByOwnerOptions = {
  limit: number;
  vector?: { queryVector: ReadonlyArray<number>; modelKey: string };
  timeRange?: TimeRange;
  chatId?: string;
};

/** Restrict the projection rows; this predicate is used where no parent alias exists. */
function withChatId(scope: SQL, chatId: string): SQL {
  return sql`(${scope} AND d.chat_id = ${chatId})`;
}

/**
 * The document-span overlap clauses shared by the required-range filter and
 * the preferred-range bonus predicate — kept as one builder so the two never
 * drift apart.
 */
function documentSpanOverlapClauses(range: TimeRange): Array<SQL> {
  const clauses: Array<SQL> = [];

  if (range.before)
    clauses.push(sql`d.first_message_at < ${tstz(range.before)}`);

  if (range.after) clauses.push(sql`d.last_message_at >= ${tstz(range.after)}`);

  return clauses;
}

function withRequiredDocumentRange(ownerScope: SQL, range: TimeRange): SQL {
  const clauses = [ownerScope, ...documentSpanOverlapClauses(range)];

  return sql`(${sql.join(clauses, sql` AND `)})`;
}

function withRequiredParentRange(
  ownerScope: SQL,
  ownerUserId: string,
  range: TimeRange,
): SQL {
  const rangeClauses: Array<SQL> = [];

  if (range.after)
    rangeClauses.push(sql`em.created_at >= ${tstz(range.after)}`);

  if (range.before)
    rangeClauses.push(sql`em.created_at < ${tstz(range.before)}`);

  if (rangeClauses.length === 0) return ownerScope;

  const existsPredicate = sql`EXISTS (
    SELECT 1 FROM messages em
    WHERE em.chat_id = c.id
      AND current_setting('app.current_user_id', true) = ${ownerUserId}
      AND ${eligibleMessagePredicate('em')}
      AND ${sql.join(rangeClauses, sql` AND `)}
  )`;

  return sql`(${ownerScope} AND ${existsPredicate})`;
}

function rangeOverlapPredicate(range: TimeRange): SQL {
  const clauses = documentSpanOverlapClauses(range);

  return clauses.length > 0
    ? sql`(${sql.join(clauses, sql` AND `)})`
    : sql`true`;
}

export function resolveSearchScopes(
  ownerUserId: string,
  timeRange?: TimeRange,
  chatId?: string,
) {
  const baseOwnerDoc = sql`d.owner_user_id = ${ownerUserId}`;
  const baseOwnerParent = sql`c.owner_user_id = ${ownerUserId}`;

  // A search of all Chats leaves subagents out; one named Chat can be one.
  const ownerDoc = chatId
    ? withChatId(baseOwnerDoc, chatId)
    : sql`(${baseOwnerDoc} AND d.chat_id NOT IN (
        SELECT s.id FROM chats s
        WHERE s.owner_user_id = ${ownerUserId} AND s.spawned_by_chat_id IS NOT NULL
      ))`;

  const ownerParent = chatId
    ? sql`(${baseOwnerParent} AND c.id = ${chatId})`
    : sql`(${baseOwnerParent} AND c.spawned_by_chat_id IS NULL)`;

  const isRequired = timeRange?.constraint === 'required';

  return {
    scope: {
      document: isRequired
        ? withRequiredDocumentRange(ownerDoc, timeRange)
        : ownerDoc,
      parent: isRequired
        ? withRequiredParentRange(ownerParent, ownerUserId, timeRange)
        : ownerParent,
    },
    rangePreference:
      timeRange?.constraint === 'preferred'
        ? { predicate: rangeOverlapPredicate(timeRange), weight: 0.25 }
        : undefined,
  };
}
