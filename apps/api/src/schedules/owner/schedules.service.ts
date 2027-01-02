import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { ChatsRepository } from '../../chats/chats-repository';
import type { ChatSchedule } from '../../db/schema';
import {
  TenantDbService,
  type Db,
  type TenantRunner,
} from '../../db/tenant-db.service';
import { retryRunTransaction } from '../../runs/run-transaction';
import { ChatScheduleStore, nextScheduleTime } from '../chat-schedule-store';
import type {
  OwnedScheduleResponse,
  ScheduleResponse,
} from '../dto/schedules.dto';

function toResponse(schedule: ChatSchedule) {
  return {
    id: schedule.id,
    number: schedule.seq,
    chatId: schedule.chatId,
    title: schedule.title,
    prompt: schedule.prompt,
    at: schedule.at,
    cron: schedule.cron,
    timeZone: schedule.timeZone,
    nextAt: schedule.nextAt,
    pausedAt: schedule.pausedAt,
    problem: schedule.problem,
  } satisfies ScheduleResponse;
}

/**
 * The first planned time after now. A stored time that is still to come is
 * that time, and `nextScheduleTime` would count from it to the one after. A
 * schedule with one time keeps it, so a time that passed is due at once.
 */
function resumeTime(schedule: ChatSchedule, now: Date): Date {
  return schedule.nextAt > now
    ? schedule.nextAt
    : (nextScheduleTime(schedule, now) ?? schedule.nextAt);
}

/**
 * The owner's schedules (scheduled-runs D8). Every read and write runs in the
 * owner's tenant scope, so a schedule of another owner is not found.
 */
@Injectable()
export class SchedulesService {
  constructor(
    @Inject(TenantDbService)
    private readonly tenantDb: TenantRunner,
  ) {}

  async listOfChat(
    chatId: string,
    ownerUserId: string,
  ): Promise<Array<ScheduleResponse>> {
    const schedules = await this.tenantDb.runAs(ownerUserId, async (tx) =>
      (await new ChatsRepository(tx).findById(chatId, ownerUserId)) ===
      undefined
        ? undefined
        : new ChatScheduleStore(tx).list({ chatId, ownerUserId }),
    );

    if (schedules === undefined) throw new NotFoundException('Chat not found');

    return schedules.map(toResponse);
  }

  async listOwned(ownerUserId: string): Promise<Array<OwnedScheduleResponse>> {
    const rows = await this.tenantDb.runAs(ownerUserId, (tx) =>
      new ChatScheduleStore(tx).listOwned(ownerUserId),
    );

    return rows.map(({ schedule, chatTitle }) => ({
      ...toResponse(schedule),
      chatTitle,
    }));
  }

  /** Pauses or resumes. The state it already has changes nothing. */
  async setPaused(
    id: string,
    ownerUserId: string,
    paused: boolean,
  ): Promise<ScheduleResponse> {
    const changed = await this.write(ownerUserId, (tx) =>
      this.changePause(tx, { id, ownerUserId, paused }),
    );

    if (changed === undefined)
      throw new NotFoundException('Schedule not found');

    return toResponse(changed);
  }

  /** Allowed in an archived Chat too, so an owner can always end one. */
  async remove(id: string, ownerUserId: string): Promise<void> {
    const removed = await this.write(ownerUserId, async (tx) => {
      const store = new ChatScheduleStore(tx);
      const held = await store.lockById(id, ownerUserId);

      if (held !== undefined) await store.removeById(id, ownerUserId);

      return held;
    });

    if (removed === undefined)
      throw new NotFoundException('Schedule not found');
  }

  private async changePause(
    tx: Db,
    change: { id: string; ownerUserId: string; paused: boolean },
  ): Promise<ChatSchedule | undefined> {
    const { id, ownerUserId, paused } = change;
    const store = new ChatScheduleStore(tx);
    const held = await store.lockById(id, ownerUserId);

    if (held === undefined) return undefined;

    if (!paused && held.chat.archivedAt !== null)
      throw new ConflictException({
        statusCode: 409,
        message:
          'A schedule cannot resume in an archived Chat. Unarchive the Chat first.',
        code: 'archived',
      });

    if (paused === (held.schedule.pausedAt !== null)) return held.schedule;

    const now = await new ChatsRepository(tx).transactionNow();

    await (paused
      ? store.pause(id, ownerUserId, now)
      : store.resume(id, ownerUserId, resumeTime(held.schedule, now)));

    return store.findById(id, ownerUserId);
  }

  private write<T>(
    ownerUserId: string,
    work: (tx: Db) => Promise<T>,
  ): Promise<T> {
    return retryRunTransaction(() => this.tenantDb.runAs(ownerUserId, work));
  }
}
