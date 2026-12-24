import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  pgPolicy,
  pgTable,
  text,
  uuid,
} from 'drizzle-orm/pg-core';

import { chats } from './chats';
import { timestamptz } from './columns';

export const reportTypes = [
  'tool',
  'configuration',
  'model',
  'context',
  'prompt_injection',
  'other',
] as const;

export type ReportType = (typeof reportTypes)[number];

export const MAX_REPORT_DESCRIPTION_LENGTH = 2000;

/**
 * What the assistant observed during a Run (assistant-reports design D1). `id`
 * is a UUIDv7 from the API, so id order is time order and the last id is the
 * page cursor. `run_id` and `message_id` have no foreign key: the Chat cascade
 * already removes the row with them. `tool_call_id` is not unique in a Run,
 * since some providers number calls per response. `FORCE ROW LEVEL SECURITY` is hand-appended in the
 * migration.
 */
export const reports = pgTable(
  'reports',
  {
    id: uuid('id').primaryKey(),
    ownerUserId: text('owner_user_id').notNull(),
    chatId: uuid('chat_id').notNull(),
    runId: uuid('run_id').notNull(),
    // The message the Run answered at that time; a steer moves the Run on.
    messageId: uuid('message_id'),
    toolCallId: text('tool_call_id').notNull(),
    type: text('type').notNull().$type<ReportType>(),
    description: text('description').notNull(),
    // The model that served the Run when the report was written.
    modelId: text('model_id').notNull(),
    steadVersion: text('stead_version').notNull(),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'reports_chat_owner_fk',
      columns: [t.chatId, t.ownerUserId],
      foreignColumns: [chats.id, chats.ownerUserId],
    }).onDelete('cascade'),
    // Serves the per-Run count.
    index('reports_run_idx').on(t.runId),
    index('reports_owner_id_idx').on(t.ownerUserId, t.id),
    // Serves the cascade when a Chat is deleted.
    index('reports_chat_idx').on(t.chatId),
    check(
      'reports_type',
      sql`${t.type} in ('tool', 'configuration', 'model', 'context', 'prompt_injection', 'other')`,
    ),
    check(
      'reports_description_length',
      sql`char_length(${t.description}) between 1 and 2000`,
    ),
    pgPolicy('reports_owner', {
      using: sql`owner_user_id = current_setting('app.current_user_id', true)`,
    }),
    // Every owner's rows, read-only. Only `ReportsService.listAll` sets the
    // marker, behind the Administration guard. An owner identity cancels it, so
    // it never widens an owner's transaction (assistant-reports design D5).
    pgPolicy('reports_administration_read', {
      for: 'select',
      using: sql`current_setting('app.reports_administration', true) = '1' and coalesce(current_setting('app.current_user_id', true), '') = ''`,
    }),
  ],
).enableRLS();
