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
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { chatJobs } from './chat-jobs';
import { chats } from './chats';
import { timestamptz } from './columns';

export const monitorSourceKinds = ['bash'] as const;

export type MonitorSourceKind = (typeof monitorSourceKinds)[number];

export const monitorStates = [
  'starting',
  'active',
  'stale',
  'settled',
  'stopped',
  'expired',
  'denied',
] as const;

export type MonitorState = (typeof monitorStates)[number];

/**
 * A watch and its single undelivered batch, for every source. Each source
 * keeps its own cursors in a detail table keyed by the monitor id. An eligible
 * batch can survive settlement, but not expiry or stop.
 */
export const monitors = pgTable(
  'monitors',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerUserId: text('owner_user_id').notNull(),
    chatId: uuid('chat_id').notNull(),
    sourceKind: text('source_kind').notNull().$type<MonitorSourceKind>(),
    /** The canonical locator text, such as `job://bash-4`. */
    source: text('source').notNull(),
    /** The identity of the watched thing: the job id for Bash. */
    sourceKey: text('source_key').notNull(),
    state: text('state').notNull().$type<MonitorState>(),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    expiresAt: timestamptz('expires_at').notNull(),
    observedAt: timestamptz('observed_at'),
    observeAt: timestamptz('observe_at'),
    staleReason: text('stale_reason'),
    staleSince: timestamptz('stale_since'),
    batchId: uuid('batch_id'),
    eligibleAt: timestamptz('eligible_at'),
  },
  (t) => [
    foreignKey({
      name: 'monitors_chat_owner_fk',
      columns: [t.chatId, t.ownerUserId],
      foreignColumns: [chats.id, chats.ownerUserId],
    }).onDelete('cascade'),
    unique('monitors_id_chat_owner_unique').on(t.id, t.chatId, t.ownerUserId),
    uniqueIndex('monitors_one_active_source_idx')
      .on(t.chatId, t.sourceKind, t.sourceKey)
      .where(sql`${t.state} in ('starting', 'active', 'stale')`),
    index('monitors_chat_idx').on(t.chatId),
    index('monitors_observe_idx')
      .on(t.observeAt)
      .where(sql`${t.observeAt} is not null`),
    check(
      'monitors_batch_identity_and_deadline',
      sql`(${t.batchId} is null) = (${t.eligibleAt} is null)`,
    ),
    pgPolicy('monitors_owner', {
      using: sql`owner_user_id = current_setting('app.current_user_id', true)`,
    }),
  ],
).enableRLS();

export type Monitor = InferSelectModel<typeof monitors>;

/** Only original byte positions are stored. */
export const bashMonitorCursors = pgTable(
  'bash_monitor_cursors',
  {
    monitorId: uuid('monitor_id').primaryKey(),
    ownerUserId: text('owner_user_id').notNull(),
    chatId: uuid('chat_id').notNull(),
    jobId: uuid('job_id').notNull(),
    stdoutBaseline: integer('stdout_baseline').notNull().default(0),
    stderrBaseline: integer('stderr_baseline').notNull().default(0),
    stdoutObserved: integer('stdout_observed').notNull().default(0),
    stderrObserved: integer('stderr_observed').notNull().default(0),
    stdoutReported: integer('stdout_reported').notNull().default(0),
    stderrReported: integer('stderr_reported').notNull().default(0),
    stdoutTruncated: boolean('stdout_truncated').notNull().default(false),
    stderrTruncated: boolean('stderr_truncated').notNull().default(false),
  },
  (t) => [
    foreignKey({
      name: 'bash_monitor_cursors_monitor_fk',
      columns: [t.monitorId, t.chatId, t.ownerUserId],
      foreignColumns: [monitors.id, monitors.chatId, monitors.ownerUserId],
    }).onDelete('cascade'),
    foreignKey({
      name: 'bash_monitor_cursors_job_chat_owner_fk',
      columns: [t.jobId, t.chatId, t.ownerUserId],
      foreignColumns: [chatJobs.id, chatJobs.chatId, chatJobs.ownerUserId],
    }).onDelete('cascade'),
    check(
      'bash_monitor_cursors_cursor_order',
      sql`0 <= ${t.stdoutBaseline}
        and ${t.stdoutBaseline} <= ${t.stdoutReported}
        and ${t.stdoutReported} <= ${t.stdoutObserved}
        and 0 <= ${t.stderrBaseline}
        and ${t.stderrBaseline} <= ${t.stderrReported}
        and ${t.stderrReported} <= ${t.stderrObserved}`,
    ),
    pgPolicy('bash_monitor_cursors_owner', {
      using: sql`owner_user_id = current_setting('app.current_user_id', true)`,
    }),
  ],
).enableRLS();

export type BashMonitorCursor = InferSelectModel<typeof bashMonitorCursors>;

/** A Bash monitor: its common row joined to its cursors. */
export type BashMonitor = Monitor &
  Omit<BashMonitorCursor, 'monitorId' | 'ownerUserId' | 'chatId'>;

/** All monitors in a Chat share this allowance. Keep the existing SQL name. */
export const monitorWakes = pgTable(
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
