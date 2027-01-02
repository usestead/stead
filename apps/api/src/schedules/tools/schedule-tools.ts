import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { isCompactCommand } from '../../chats/commands';
import { ChatsRepository } from '../../chats/chats-repository';
import { formatScheduleTime } from '../../chats/schedule-item';
import {
  chatDeliveries,
  messages,
  runEvents,
  runs,
  type ChatSchedule,
} from '../../db/schema';
import { type Db } from '../../db/tenant-db.service';
import { resolveInstanceTimezone } from '../../prompts/temporal-anchor';
import { loadPackagedTemplate } from '../../prompts/template-engine';
import { loadPackagedToolDescription } from '../../prompts/tool-descriptions';
import {
  type Tool,
  type ToolContext,
  type ToolResult,
} from '../../tools/types';
import { ChatScheduleStore } from '../chat-schedule-store';
import { resolveTimeRule, type TimeRefusal } from '../times/time-rule';

type ScheduleInput = {
  title: string;
  prompt: string;
  at?: string;
  cron?: string;
  timeZone?: string;
};

type Failure = TimeRefusal | 'not_allowed' | 'archived' | 'limit' | 'not_found';

const renderFailure = loadPackagedTemplate<{ readonly [F in Failure]?: true }>(
  `${__dirname}/..`,
  'schedule-failure',
);

const failure = (type: Failure, schedules?: Array<unknown>): ToolResult => ({
  status: 'error',
  type,
  message: renderFailure({ [type]: true }),
  ...(schedules !== undefined && { schedules }),
});

function scopeOf({ chatId, userId }: ToolContext) {
  return { chatId, ownerUserId: userId };
}

/** What the model sees of a schedule. */
function describe({ seq, title, nextAt, timeZone, pausedAt }: ChatSchedule) {
  return {
    id: seq,
    title,
    ...(pausedAt === null
      ? { next: formatScheduleTime(nextAt, timeZone) }
      : { paused: true }),
  };
}

const describeAll = async (tx: Db, context: ToolContext) =>
  (await new ChatScheduleStore(tx).list(scopeOf(context))).map(describe);

/**
 * Only the owner makes schedules, or one instruction could grow without them
 * (scheduled-runs D6). The origin of the Run is no proof, because a monitor
 * wakes a Run of the origin `owner` too. The owner must have started the Run
 * with a send or a follow-up, or sent a message that reached it. A command such
 * as `/compact` is no such message.
 */
async function isOwnersRun(tx: Db, context: ToolContext): Promise<boolean> {
  if (context.runId === undefined) return false;

  // `run.created` names the first message: `runs.message_id` moves with each
  // delivery, such as the notice of a job that settles during the Run.
  const [run] = await tx
    .select({
      sender: messages.senderUserId,
      followUpAction: runs.followUpAction,
    })
    .from(runs)
    .leftJoin(
      runEvents,
      and(eq(runEvents.runId, runs.id), eq(runEvents.eventType, 'run.created')),
    )
    .leftJoin(
      messages,
      and(
        eq(messages.chatId, runs.chatId),
        sql`${messages.id}::text = ${runEvents.payload}->>'messageId'`,
      ),
    )
    .where(and(eq(runs.id, context.runId), eq(runs.userId, context.userId)));

  if (run?.sender === context.userId || run?.followUpAction != null)
    return true;

  const delivered = await tx
    .select({ producer: chatDeliveries.producer, parts: chatDeliveries.parts })
    .from(chatDeliveries)
    .where(
      and(
        eq(chatDeliveries.runId, context.runId),
        eq(chatDeliveries.ownerUserId, context.userId),
        eq(chatDeliveries.producer, 'owner'),
        eq(chatDeliveries.state, 'delivered'),
      ),
    );

  return delivered.some((item) => !isCompactCommand(item));
}

export const scheduleTool: Tool<ScheduleInput> = {
  id: 'schedule',
  description: loadPackagedToolDescription('schedule'),
  classification: 'read_only',
  // The call writes a row, so its result must say what committed.
  interruptFate: () => 'finish',
  inputSchema: z.strictObject({
    title: z.string().trim().min(1).max(80),
    prompt: z.string().trim().min(1).max(4000),
    at: z.string().optional(),
    cron: z.string().optional(),
    timeZone: z.string().optional(),
  }),
  execute: (context, { title, prompt, at, cron, timeZone }) =>
    context.ownerDb.run(async (tx) => {
      if (!(await isOwnersRun(tx, context))) return failure('not_allowed');

      const zone = timeZone ?? resolveInstanceTimezone();
      const now = await new ChatsRepository(tx).transactionNow();
      const time = resolveTimeRule({ at, cron, timeZone: zone }, now);

      if ('refusal' in time) return failure(time.refusal);

      const added = await new ChatScheduleStore(tx).add(scopeOf(context), {
        ...time.rule,
        title,
        prompt,
        timeZone: time.timeZone,
        nextAt: time.nextAt,
      });

      return 'schedule' in added
        ? {
            status: 'success',
            schedule: describe(added.schedule),
            schedules: await describeAll(tx, context),
          }
        : failure(added.status);
    }),
};

export const unscheduleTool: Tool<{ id: number }> = {
  id: 'unschedule',
  description: loadPackagedToolDescription('unschedule'),
  classification: 'read_only',
  interruptFate: () => 'finish',
  inputSchema: z.strictObject({ id: z.number().int().min(0) }),
  execute: (context, { id }) =>
    context.ownerDb.run(async (tx) => {
      const removed = await new ChatScheduleStore(tx).remove(
        scopeOf(context),
        id,
      );

      const schedules = await describeAll(tx, context);

      return removed
        ? { status: 'success', removed: id, schedules }
        : failure('not_found', schedules);
    }),
};
