import { sql } from 'drizzle-orm';
import {
  index,
  pgPolicy,
  pgTable,
  primaryKey,
  text,
  uuid,
} from 'drizzle-orm/pg-core';

import { users } from './auth';
import { chats } from './chats';

/**
 * The last finished turn Run of a Chat whose outcome a user has seen
 * (unseen-chat-outcomes design D3). Keyed by the pair, as a pin is, because
 * what was seen belongs to the reader and not to the Chat.
 *
 * `seen_run_id` has no foreign key by design: a Run leaves only with its Chat,
 * and a key would make this write lock `runs` after `chats`, against the order
 * Chat deletion uses. `FORCE ROW LEVEL SECURITY` is hand-appended in the
 * migration.
 */
export const chatSeenMarkers = pgTable(
  'chat_seen_markers',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    chatId: uuid('chat_id')
      .notNull()
      .references(() => chats.id, { onDelete: 'cascade' }),
    seenRunId: uuid('seen_run_id').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.chatId] }),
    // Chat deletion cascades by chat_id alone.
    index('chat_seen_markers_chat_id_idx').on(t.chatId),
    pgPolicy('chat_seen_markers_owner', {
      using: sql`user_id = current_setting('app.current_user_id', true)`,
      withCheck: sql`user_id = current_setting('app.current_user_id', true) AND chat_id IN (SELECT id FROM chats WHERE owner_user_id = current_setting('app.current_user_id', true))`,
    }),
  ],
).enableRLS();
