import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { sql } from 'drizzle-orm';

import { failureKind } from '../../db/loggable-error';
import { TenantDbService } from '../../db/tenant-db.service';
import {
  WorkerProfileService,
  type WorkerConcurrencyResolver,
} from '../../instance-config/worker-profile.service';
import { QUEUE, type Queue } from '../../queue/queue';
import { SCHEDULES_LOOK_QUEUE } from '../run-queues';
import { ScheduleRunService, type DueSchedule } from './schedule-run.service';

const EVERY_MINUTE = '* * * * *';

/**
 * Finds the due schedules of every owner each minute, on a process that
 * executes Runs (scheduled-runs D2). The rows are the only state, so nothing
 * here needs a retry: the next look finds what this one missed.
 */
@Injectable()
export class ScheduleLookWorker implements OnApplicationBootstrap {
  private readonly logger = new Logger(ScheduleLookWorker.name);

  constructor(
    @Inject(QUEUE)
    private readonly queue: Pick<Queue, 'ensureQueue' | 'consume' | 'schedule'>,
    @Inject(WorkerProfileService)
    private readonly profile: WorkerConcurrencyResolver,
    @Inject(TenantDbService)
    private readonly tenantDb: Pick<TenantDbService, 'runAsPublic'>,
    @Inject(ScheduleRunService)
    private readonly schedules: Pick<ScheduleRunService, 'fire'>,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (this.profile.concurrencyFor('runs') === null) return;

    await this.queue.ensureQueue(SCHEDULES_LOOK_QUEUE);
    await this.queue.consume(SCHEDULES_LOOK_QUEUE, () => this.look());
    await this.queue.schedule(SCHEDULES_LOOK_QUEUE, EVERY_MINUTE);
    // The first look also reports a database without the function's owner. It
    // catches its errors, and it must not hold back an HTTP listen.
    void this.look();
  }

  async look(): Promise<void> {
    const due = await this.findDue().catch((error: unknown) => {
      this.logger.error(
        `Cannot look for due schedules: ${failureKind(error)}. Run pnpm db:provision-rls if the database is not provisioned.`,
      );

      return [];
    });

    for (const schedule of due) {
      try {
        await this.schedules.fire(schedule);
      } catch (error) {
        this.logger.error(
          `Could not start the Run of schedule ${schedule.scheduleId}: ${failureKind(error)}`,
        );
      }
    }
  }

  private async findDue(): Promise<Array<DueSchedule>> {
    const rows = await this.tenantDb.runAsPublic((tx) =>
      tx.execute<{ schedule_id: string; schedule_owner_user_id: string }>(
        sql`select schedule_id, schedule_owner_user_id from stead_due_schedules()`,
        'objects',
      ),
    );

    return [...rows].map((row) => ({
      scheduleId: row.schedule_id,
      ownerUserId: row.schedule_owner_user_id,
    }));
  }
}
