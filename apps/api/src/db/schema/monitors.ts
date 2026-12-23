import { type InferSelectModel, sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgPolicy,
  pgTable,
  primaryKey,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { chatJobs } from './chat-jobs';
import { chats } from './chats';
import { timestamptz } from './columns';

export const monitorSourceKinds = ['bash', 'github_pull_request'] as const;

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
    /** The identity of the watched thing: the job id for Bash, the pull request node id for GitHub. */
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
    // Serves the job FK's cascade and the reads of one job's monitors.
    index('bash_monitor_cursors_job_idx').on(t.jobId),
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

/**
 * What a GitHub pull request monitor remembers between observations. The
 * snapshot, the seen ids, the per-head CI state, and the pending changes are
 * JSON the source owns; the database stores them and never reads inside them.
 */
export const githubPullRequestMonitors = pgTable(
  'github_pull_request_monitors',
  {
    monitorId: uuid('monitor_id').primaryKey(),
    ownerUserId: text('owner_user_id').notNull(),
    chatId: uuid('chat_id').notNull(),
    prNodeId: text('pr_node_id').notNull(),
    /** `installation` until Owner Credentials exist (#2273). */
    credentialKey: text('credential_key').notNull(),
    /** Review and comment activity at or before this time is quiet. */
    baselineAt: timestamptz('baseline_at').notNull(),
    /** The last snapshot this monitor compared against. */
    disclosed: jsonb('disclosed').notNull(),
    seenItemIds: jsonb('seen_item_ids').notNull().default([]),
    /** Per head: reported failed check ids, the failure flag, the reported settlement signature. */
    ci: jsonb('ci').notNull().default({}),
    /** The changes of the pending batch, in the order they were classified. */
    pending: jsonb('pending').notNull().default([]),
    accessLostAt: timestamptz('access_lost_at'),
    gapReason: text('gap_reason'),
    gapStart: timestamptz('gap_start'),
    gapEnd: timestamptz('gap_end'),
  },
  (t) => [
    foreignKey({
      name: 'github_pull_request_monitors_monitor_fk',
      columns: [t.monitorId, t.chatId, t.ownerUserId],
      foreignColumns: [monitors.id, monitors.chatId, monitors.ownerUserId],
    }).onDelete('cascade'),
    pgPolicy('github_pull_request_monitors_owner', {
      using: sql`owner_user_id = current_setting('app.current_user_id', true)`,
    }),
  ],
).enableRLS();

export type GithubPullRequestMonitor = InferSelectModel<
  typeof githubPullRequestMonitors
>;

const githubSystemOnly = sql`current_setting('app.github_system', true) = '1'`;

/**
 * The shared view of one pull request for one credential. It has no Owner
 * column: only the GitHub module's system lane reads it, and a tenant query
 * without the marker sees no rows (design D4, accepted risk in the threat model).
 */
export const githubPullRequestObservations = pgTable(
  'github_pull_request_observations',
  {
    credentialKey: text('credential_key').notNull(),
    prNodeId: text('pr_node_id').notNull(),
    url: text('url').notNull(),
    snapshot: jsonb('snapshot').notNull(),
    observedAt: timestamptz('observed_at').notNull(),
    nextPollAt: timestamptz('next_poll_at').notNull(),
    failureReason: text('failure_reason'),
    failureSince: timestamptz('failure_since'),
  },
  (t) => [
    primaryKey({
      name: 'github_pull_request_observations_pk',
      columns: [t.credentialKey, t.prNodeId],
    }),
    pgPolicy('github_pull_request_observations_system', {
      for: 'all',
      using: githubSystemOnly,
      withCheck: githubSystemOnly,
    }),
  ],
).enableRLS();

export type GithubPullRequestObservation = InferSelectModel<
  typeof githubPullRequestObservations
>;

/** Which pull requests a credential polls, and until when. One row per monitor. */
export const githubPullRequestLeases = pgTable(
  'github_pull_request_leases',
  {
    monitorId: uuid('monitor_id').primaryKey(),
    credentialKey: text('credential_key').notNull(),
    prNodeId: text('pr_node_id').notNull(),
    expiresAt: timestamptz('expires_at').notNull(),
  },
  (t) => [
    index('github_pull_request_leases_pr_idx').on(t.credentialKey, t.prNodeId),
    pgPolicy('github_pull_request_leases_system', {
      for: 'all',
      using: githubSystemOnly,
      withCheck: githubSystemOnly,
    }),
  ],
).enableRLS();

export type GithubPullRequestLease = InferSelectModel<
  typeof githubPullRequestLeases
>;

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
