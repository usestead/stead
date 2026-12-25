import { sql } from 'drizzle-orm';
import {
  index,
  integer,
  pgPolicy,
  pgTable,
  text,
  uuid,
} from 'drizzle-orm/pg-core';

import { users } from './auth';
import { timestamptz } from './columns';

/**
 * The count of Chat-to-Chat messages on one write chain (chat-messaging). A
 * row exists from the first charge: a Run whose `write_chain_id` names no row
 * is on a chain with the count zero. The count lives outside the Runs because
 * they cascade with their Chat, and a chain can span several Chats.
 *
 * NOTE: `.enableRLS()` only emits ENABLE. The migration ALSO issues
 * `FORCE ROW LEVEL SECURITY` (src/db/AGENTS.md P1); re-add FORCE if it is
 * regenerated.
 */
export const writeChains = pgTable(
  'write_chains',
  {
    id: uuid('id').primaryKey(),
    ownerUserId: text('owner_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    count: integer('count').notNull(),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    // The delete of a Chat looks up its owner's chains.
    index('write_chains_owner_idx').on(t.ownerUserId),
    pgPolicy('write_chains_owner', {
      using: sql`owner_user_id = current_setting('app.current_user_id', true)`,
    }),
  ],
).enableRLS();
