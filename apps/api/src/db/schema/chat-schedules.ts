import { InferSelectModel, sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  pgPolicy,
  pgTable,
  text,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

import { chats } from './chats';
import { timestamptz } from './columns';

export const scheduleProblems = ['no_mode', 'no_model'] as const;

/** Why a due schedule could start no Run. */
export type ScheduleProblem = (typeof scheduleProblems)[number];

/**
 * The schedules of a Chat (scheduled-runs design D2). The row is the only
 * state: a look each minute finds the ones that are due through
 * `stead_due_schedules()`. `FORCE ROW LEVEL SECURITY` and that function are
 * hand-appended in the migration.
 */
export const chatSchedules = pgTable(
  'chat_schedules',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerUserId: text('owner_user_id').notNull(),
    chatId: uuid('chat_id').notNull(),
    /** The number that the model and the owner see, unique in its Chat. */
    seq: integer('seq').notNull(),
    title: text('title').notNull(),
    prompt: text('prompt').notNull(),
    /** A local time in `time_zone`, for a schedule that fires one time. */
    at: text('at'),
    cron: text('cron'),
    timeZone: text('time_zone').notNull(),
    nextAt: timestamptz('next_at').notNull(),
    pausedAt: timestamptz('paused_at'),
    problem: text('problem').$type<ScheduleProblem>(),
    problemAt: timestamptz('problem_at'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'chat_schedules_chat_owner_fk',
      columns: [t.chatId, t.ownerUserId],
      foreignColumns: [chats.id, chats.ownerUserId],
    }).onDelete('cascade'),
    unique('chat_schedules_chat_seq_unique').on(t.chatId, t.seq),
    index('chat_schedules_due_idx')
      .on(t.nextAt)
      .where(sql`${t.pausedAt} is null`),
    index('chat_schedules_owner_idx').on(t.ownerUserId),
    check(
      'chat_schedules_one_rule',
      sql`(${t.at} is null) <> (${t.cron} is null)`,
    ),
    check(
      'chat_schedules_problem',
      sql`${t.problem} in ('no_mode', 'no_model')`,
    ),
    check(
      'chat_schedules_problem_time',
      sql`(${t.problem} is null) = (${t.problemAt} is null)`,
    ),
    pgPolicy('chat_schedules_owner', {
      using: sql`owner_user_id = current_setting('app.current_user_id', true)`,
    }),
  ],
).enableRLS();

export type ChatSchedule = InferSelectModel<typeof chatSchedules>;
