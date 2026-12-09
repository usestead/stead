import { type InferSelectModel, sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgPolicy,
  pgTable,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { chatJobs } from './chat-jobs';
import { chats } from './chats';
import { timestamptz } from './columns';

export const bashMonitorStates = [
  'starting',
  'active',
  'stale',
  'settled',
  'stopped',
  'expired',
  'denied',
] as const;

export type BashMonitorState = (typeof bashMonitorStates)[number];

/**
 * A watch and its single undelivered batch. Only original byte positions are
 * stored. An eligible batch can survive settlement, but not expiry or stop.
 */
export const bashMonitors = pgTable(
  'bash_monitors',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerUserId: text('owner_user_id').notNull(),
    chatId: uuid('chat_id').notNull(),
    jobId: uuid('job_id').notNull(),
    state: text('state').notNull().$type<BashMonitorState>(),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    expiresAt: timestamptz('expires_at').notNull(),
    observedAt: timestamptz('observed_at'),
    observeAt: timestamptz('observe_at'),
    stdoutBaseline: integer('stdout_baseline').notNull().default(0),
    stderrBaseline: integer('stderr_baseline').notNull().default(0),
    stdoutObserved: integer('stdout_observed').notNull().default(0),
    stderrObserved: integer('stderr_observed').notNull().default(0),
    stdoutReported: integer('stdout_reported').notNull().default(0),
    stderrReported: integer('stderr_reported').notNull().default(0),
    stdoutTruncated: boolean('stdout_truncated').notNull().default(false),
    stderrTruncated: boolean('stderr_truncated').notNull().default(false),
    batchId: uuid('batch_id'),
    eligibleAt: timestamptz('eligible_at'),
  },
  (t) => [
    foreignKey({
      name: 'bash_monitors_job_chat_owner_fk',
      columns: [t.jobId, t.chatId, t.ownerUserId],
      foreignColumns: [chatJobs.id, chatJobs.chatId, chatJobs.ownerUserId],
    }).onDelete('cascade'),
    uniqueIndex('bash_monitors_one_active_source_idx')
      .on(t.jobId)
      .where(sql`${t.state} in ('starting', 'active', 'stale')`),
    index('bash_monitors_chat_idx').on(t.chatId),
    index('bash_monitors_observe_idx')
      .on(t.observeAt)
      .where(sql`${t.observeAt} is not null`),
    check(
      'bash_monitors_cursor_order',
      sql`0 <= ${t.stdoutBaseline}
        and ${t.stdoutBaseline} <= ${t.stdoutReported}
        and ${t.stdoutReported} <= ${t.stdoutObserved}
        and 0 <= ${t.stderrBaseline}
        and ${t.stderrBaseline} <= ${t.stderrReported}
        and ${t.stderrReported} <= ${t.stderrObserved}`,
    ),
    check(
      'bash_monitors_batch_identity_and_deadline',
      sql`(${t.batchId} is null) = (${t.eligibleAt} is null)`,
    ),
    pgPolicy('bash_monitors_owner', {
      using: sql`owner_user_id = current_setting('app.current_user_id', true)`,
    }),
  ],
).enableRLS();

export type BashMonitor = InferSelectModel<typeof bashMonitors>;

/** Monitor-only continuations and idle Runs use the same rolling allowance. */
export const bashMonitorWakes = pgTable(
  'bash_monitor_wakes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerUserId: text('owner_user_id').notNull(),
    chatId: uuid('chat_id').notNull(),
    usedAt: timestamptz('used_at').notNull(),
  },
  (t) => [
    foreignKey({
      name: 'bash_monitor_wakes_chat_owner_fk',
      columns: [t.chatId, t.ownerUserId],
      foreignColumns: [chats.id, chats.ownerUserId],
    }).onDelete('cascade'),
    index('bash_monitor_wakes_chat_time_idx').on(t.chatId, t.usedAt),
    pgPolicy('bash_monitor_wakes_owner', {
      using: sql`owner_user_id = current_setting('app.current_user_id', true)`,
    }),
  ],
).enableRLS();
