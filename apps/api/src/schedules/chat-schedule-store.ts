import { and, asc, count, eq, isNull, sql, type SQL } from 'drizzle-orm';

import { ChatsRepository } from '../chats/chats-repository';
import {
  chats,
  chatSchedules,
  type ChatSchedule,
  type ScheduleProblem,
} from '../db/schema';
import { type Db } from '../db/tenant-db.service';
import { nextCronTime, type TimeRule } from './times/time-rule';

export const MAX_SCHEDULES_PER_CHAT = 10;
export const MAX_SCHEDULES_PER_OWNER = 50;

type ScheduleScope = {
  readonly chatId: string;
  readonly ownerUserId: string;
};

type NewSchedule = TimeRule & {
  readonly title: string;
  readonly prompt: string;
  readonly timeZone: string;
  readonly nextAt: Date;
};

type AddResult =
  | {
      readonly status: 'created' | 'existing';
      readonly schedule: ChatSchedule;
    }
  | { readonly status: 'not_found' | 'archived' | 'limit' };

/** The time after a fire, or undefined for a schedule that has no other. */
export function nextScheduleTime(
  {
    cron,
    timeZone,
    nextAt,
  }: Pick<ChatSchedule, 'cron' | 'timeZone' | 'nextAt'>,
  now: Date,
): Date | undefined {
  if (cron === null) return undefined;

  const next = nextCronTime(cron, timeZone, nextAt, now);

  // It had a time when it was stored. Without one now, an error keeps the row.
  if (next === undefined) throw new Error('The schedule has no next time.');

  return next;
}

/**
 * The schedules of one Chat. Each write holds the Chat lock, so a number is
 * taken one time and a fire never meets a half-made change.
 */
export class ChatScheduleStore {
  constructor(private readonly tx: Db) {}

  async add(scope: ScheduleScope, schedule: NewSchedule): Promise<AddResult> {
    const chat = await new ChatsRepository(this.tx).lock(
      scope.chatId,
      scope.ownerUserId,
    );

    if (chat === undefined) return { status: 'not_found' };

    if (chat.archivedAt !== null) return { status: 'archived' };

    // A Chat lock cannot count the schedules of the other Chats.
    await this.tx.execute(
      sql`select pg_advisory_xact_lock(hashtext('chat-schedules'), hashtext(${scope.ownerUserId}))`,
    );

    const existing = await this.findSame(scope, schedule);

    if (existing !== undefined)
      return { status: 'existing', schedule: existing };

    const inChat = await this.count(eq(chatSchedules.chatId, scope.chatId));

    const ofOwner = await this.count(
      eq(chatSchedules.ownerUserId, scope.ownerUserId),
    );

    if (inChat >= MAX_SCHEDULES_PER_CHAT || ofOwner >= MAX_SCHEDULES_PER_OWNER)
      return { status: 'limit' };

    const [{ seq }] = await this.tx
      .update(chats)
      .set({ scheduleSeq: sql`${chats.scheduleSeq} + 1` })
      .where(eq(chats.id, scope.chatId))
      .returning({ seq: chats.scheduleSeq });

    const [created] = await this.tx
      .insert(chatSchedules)
      .values({ ...scope, ...schedule, seq })
      .returning();

    return { status: 'created', schedule: created };
  }

  /** Removes a schedule by the number that the model sees. */
  async remove(scope: ScheduleScope, seq: number): Promise<boolean> {
    await new ChatsRepository(this.tx).lock(scope.chatId, scope.ownerUserId);

    const removed = await this.tx
      .delete(chatSchedules)
      .where(and(this.inChat(scope), eq(chatSchedules.seq, seq)))
      .returning({ id: chatSchedules.id });

    return removed.length > 0;
  }

  list(scope: ScheduleScope): Promise<Array<ChatSchedule>> {
    return this.tx
      .select()
      .from(chatSchedules)
      .where(this.inChat(scope))
      .orderBy(asc(chatSchedules.seq));
  }

  async findById(
    id: string,
    ownerUserId: string,
  ): Promise<ChatSchedule | undefined> {
    const [schedule] = await this.tx
      .select()
      .from(chatSchedules)
      .where(byId(id, ownerUserId));

    return schedule;
  }

  /** After a fire: the next time, or the end of a schedule without one. */
  async advance(
    { id, ownerUserId }: Pick<ChatSchedule, 'id' | 'ownerUserId'>,
    nextAt: Date | undefined,
  ): Promise<void> {
    if (nextAt === undefined)
      await this.tx.delete(chatSchedules).where(byId(id, ownerUserId));
    else
      await this.tx
        .update(chatSchedules)
        .set({ nextAt, problem: null, problemAt: null })
        .where(byId(id, ownerUserId));
  }

  async pause(id: string, ownerUserId: string, now: Date): Promise<void> {
    await this.tx
      .update(chatSchedules)
      .set({ pausedAt: now })
      .where(byId(id, ownerUserId));
  }

  async setProblem(
    id: string,
    ownerUserId: string,
    problem: ScheduleProblem,
    problemAt: Date,
  ): Promise<void> {
    await this.tx
      .update(chatSchedules)
      .set({ problem, problemAt })
      .where(byId(id, ownerUserId));
  }

  private async findSame(
    scope: ScheduleScope,
    { title, prompt, at, cron, timeZone }: NewSchedule,
  ): Promise<ChatSchedule | undefined> {
    const [same] = await this.tx
      .select()
      .from(chatSchedules)
      .where(
        and(
          this.inChat(scope),
          eq(chatSchedules.title, title),
          eq(chatSchedules.prompt, prompt),
          eq(chatSchedules.timeZone, timeZone),
          at === null ? isNull(chatSchedules.at) : eq(chatSchedules.at, at),
          cron === null
            ? isNull(chatSchedules.cron)
            : eq(chatSchedules.cron, cron),
        ),
      );

    return same;
  }

  private async count(where: SQL): Promise<number> {
    const [{ held }] = await this.tx
      .select({ held: count() })
      .from(chatSchedules)
      .where(where);

    return held;
  }

  private inChat({ chatId, ownerUserId }: ScheduleScope) {
    return and(
      eq(chatSchedules.chatId, chatId),
      eq(chatSchedules.ownerUserId, ownerUserId),
    );
  }
}

function byId(id: string, ownerUserId: string) {
  return and(
    eq(chatSchedules.id, id),
    eq(chatSchedules.ownerUserId, ownerUserId),
  );
}
