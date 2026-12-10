import { InferSelectModel, sql } from 'drizzle-orm';
import { check, pgPolicy, pgTable, smallint, text } from 'drizzle-orm/pg-core';

import { timestamptz } from './columns';
import { users } from './auth';

// One owner's quiet-hours window (quiet-hours change). `user_id` is the primary
// key: an owner has at most one window, "no row" means quiet hours are off, and
// a write is a plain upsert on the key. text `user_id` — FK to users.id which
// is text (NextAuth).
//
// Bounds are minutes since local midnight, not `time` columns: the contract is
// integer minutes, the checks stay integer arithmetic, and no time-zone
// semantics can be misread. The window may cross midnight, so only inequality
// of the bounds is constrained, never their order. The DTO rejects the same
// inputs first with a readable error; the checks keep a direct write honest.
//
// Separate from `personalization` on purpose: that table is model context, and
// a shared row would invite a prompt template to reach the window, which the
// spec forbids.
//
// NOTE: `.enableRLS()` only emits ENABLE. The migration ALSO issues
// `FORCE ROW LEVEL SECURITY` (Drizzle cannot express it) — same as
// personalization. Re-add FORCE if this is regenerated.
export const quietHours = pgTable(
  'quiet_hours',
  {
    userId: text('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    startMinute: smallint('start_minute').notNull(),
    endMinute: smallint('end_minute').notNull(),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    check(
      'quiet_hours_start_minute_check',
      sql`${t.startMinute} between 0 and 1439 and ${t.startMinute} % 15 = 0`,
    ),
    check(
      'quiet_hours_end_minute_check',
      sql`${t.endMinute} between 0 and 1439 and ${t.endMinute} % 15 = 0`,
    ),
    check(
      'quiet_hours_bounds_differ_check',
      sql`${t.startMinute} <> ${t.endMinute}`,
    ),
    // Private to its owner, with NO public-read branch: under runAsPublic
    // (current_user = '') every policy below matches nothing, so a public share
    // never reaches its owner's window.
    pgPolicy('quiet_hours_owner_select', {
      for: 'select',
      using: sql`user_id = current_setting('app.current_user_id', true)`,
    }),
    pgPolicy('quiet_hours_owner_insert', {
      for: 'insert',
      withCheck: sql`user_id = current_setting('app.current_user_id', true)`,
    }),
    pgPolicy('quiet_hours_owner_update', {
      for: 'update',
      using: sql`user_id = current_setting('app.current_user_id', true)`,
      withCheck: sql`user_id = current_setting('app.current_user_id', true)`,
    }),
    pgPolicy('quiet_hours_owner_delete', {
      for: 'delete',
      using: sql`user_id = current_setting('app.current_user_id', true)`,
    }),
  ],
).enableRLS();

export type QuietHours = InferSelectModel<typeof quietHours>;
