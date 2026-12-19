import { type InferSelectModel, sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  pgPolicy,
  pgTable,
  text,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

import { chats } from './chats';
import { timestamptz } from './columns';

export const chatLinkOrigins = ['tool', 'owner'] as const;

export type ChatLinkOrigin = (typeof chatLinkOrigins)[number];

/**
 * The pull requests a Chat links (chat-links design D1). The link key, the URL
 * with lowercase owner and repository, makes two spellings one link; `url`
 * keeps the first added spelling. `run_id` is provenance only, with no
 * foreign key. `FORCE ROW LEVEL SECURITY` is hand-appended in the migration.
 */
export const chatLinks = pgTable(
  'chat_links',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerUserId: text('owner_user_id').notNull(),
    chatId: uuid('chat_id').notNull(),
    url: text('url').notNull(),
    linkKey: text('link_key').notNull(),
    origin: text('origin').notNull().$type<ChatLinkOrigin>(),
    runId: uuid('run_id'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'chat_links_chat_owner_fk',
      columns: [t.chatId, t.ownerUserId],
      foreignColumns: [chats.id, chats.ownerUserId],
    }).onDelete('cascade'),
    unique('chat_links_chat_link_key_unique').on(t.chatId, t.linkKey),
    check('chat_links_origin', sql`${t.origin} in ('tool', 'owner')`),
    check(
      'chat_links_tool_run',
      sql`(${t.origin} = 'tool') = (${t.runId} is not null)`,
    ),
    pgPolicy('chat_links_owner', {
      using: sql`owner_user_id = current_setting('app.current_user_id', true)`,
    }),
  ],
).enableRLS();

export type ChatLink = InferSelectModel<typeof chatLinks>;
