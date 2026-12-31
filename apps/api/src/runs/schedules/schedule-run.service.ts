import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';

import { ChatDeliveriesRepository } from '../../chats/chat-deliveries.repository';
import { ChatsRepository } from '../../chats/chats-repository';
import { createScheduleItem } from '../../chats/schedule-item';
import type { Chat, ChatSchedule } from '../../db/schema';
import {
  TenantDbService,
  type Db,
  type TenantRunner,
} from '../../db/tenant-db.service';
import {
  InstanceConfigService,
  type InstanceConfigReader,
} from '../../instance-config/instance-config.service';
import {
  ChatScheduleStore,
  nextScheduleTime,
} from '../../schedules/chat-schedule-store';
import {
  latestOwnerMode,
  messageRunMode,
} from '../chat-messages/message-run-mode';
import { JobNoticeRunService } from '../job-notice-run.service';
import { RunsRepository } from '../runs-repository';

/** One held Chat must not hold back the schedules of the others. */
const CHAT_LOCK_TIMEOUT = '2s';

export type DueSchedule = {
  readonly scheduleId: string;
  readonly ownerUserId: string;
};

/** Starts the Run of a due schedule (scheduled-runs D3). */
@Injectable()
export class ScheduleRunService {
  constructor(
    @Inject(TenantDbService)
    private readonly tenantDb: TenantRunner,
    @Inject(JobNoticeRunService)
    private readonly hostRuns: Pick<
      JobNoticeRunService,
      'createHostRun' | 'resolveStoredRunSettings' | 'dispatchHostRun'
    >,
    @Inject(InstanceConfigService)
    private readonly instanceConfig: InstanceConfigReader,
  ) {}

  /** Under the Chat lock, so another worker, a send, or a pause comes first or after. */
  async fire({ scheduleId, ownerUserId }: DueSchedule): Promise<void> {
    await this.tenantDb.runAs(ownerUserId, async (tx) => {
      await tx.execute(
        sql`select set_config('lock_timeout', ${CHAT_LOCK_TIMEOUT}, true)`,
      );

      const schedules = new ChatScheduleStore(tx);
      const found = await schedules.findById(scheduleId, ownerUserId);

      if (found === undefined) return;

      const chats = new ChatsRepository(tx);
      const chat = await chats.lock(found.chatId, ownerUserId);
      const schedule = await schedules.findById(scheduleId, ownerUserId);
      const now = await chats.transactionNow();

      if (
        chat === undefined ||
        schedule === undefined ||
        schedule.pausedAt !== null ||
        schedule.nextAt > now
      )
        return;

      if (chat.archivedAt !== null)
        return schedules.pause(scheduleId, ownerUserId, now);

      const live = await new RunsRepository(tx).findActiveByChatId(
        chat.id,
        ownerUserId,
      );

      if (live === undefined) await this.start(tx, { chat, schedule, now });
    });
  }

  private async start(
    tx: Db,
    { chat, schedule, now }: { chat: Chat; schedule: ChatSchedule; now: Date },
  ): Promise<void> {
    const { id, ownerUserId } = schedule;
    const schedules = new ChatScheduleStore(tx);
    const owner = { chatId: chat.id, ownerUserId };
    const mode = await this.modeOf(tx, owner);

    if (mode === undefined)
      return schedules.setProblem(id, ownerUserId, 'no_mode', now);

    const resolved = this.hostRuns.resolveStoredRunSettings(
      mode,
      chat.modelSelection,
      now,
    );

    if (resolved === undefined)
      return schedules.setProblem(id, ownerUserId, 'no_model', now);

    const nextAt = nextScheduleTime(schedule, now);

    const run = await this.hostRuns.createHostRun(tx, owner, resolved, {
      origin: 'schedule',
      parts: (runId) => [
        createScheduleItem({
          runId,
          schedule,
          plannedAt: schedule.nextAt,
          nextAt,
        }),
      ],
    });

    // Notices that could start no Run of their own go with this one.
    await new ChatDeliveriesRepository(tx).deliverPendingJobNotices(
      owner.chatId,
      ownerUserId,
      { messageId: run.userMessage.id, runId: run.runId },
    );
    // Stored with the Run, so a Run that restarts its host cannot fire again.
    await schedules.advance(schedule, nextAt);
    await this.hostRuns.dispatchHostRun(tx, run);
  }

  /** At most `default`, and never above what the owner last accepted here. */
  private async modeOf(tx: Db, owner: { chatId: string; ownerUserId: string }) {
    const accepted = await latestOwnerMode(tx, owner);

    return accepted === undefined
      ? undefined
      : messageRunMode(
          'default',
          accepted,
          this.instanceConfig.config.tools.permissionModes,
        );
  }
}
