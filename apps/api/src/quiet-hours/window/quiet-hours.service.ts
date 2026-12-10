import { Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';

import { quietHours, type QuietHours } from '../../db/schema';
import { TenantDbService } from '../../db/tenant-db.service';

export type QuietHoursWindowInput = {
  startMinute: number;
  endMinute: number;
};

// Every statement filters on the owner as defense-in-depth. RLS
// (`quiet_hours_owner_*`, FORCE) is the primary isolation guarantee; the filter
// is the seatbelt.
@Injectable()
export class QuietHoursService {
  constructor(private readonly tenantDb: TenantDbService) {}

  /** The owner's window, or undefined when quiet hours are off. */
  async getForOwner(userId: string): Promise<QuietHours | undefined> {
    return this.tenantDb.runAs(userId, async (tx) => {
      const [row] = await tx
        .select()
        .from(quietHours)
        .where(eq(quietHours.userId, userId))
        .limit(1);

      return row;
    });
  }

  /** Replace the owner's window; an upsert on the primary key. */
  async setForOwner(
    userId: string,
    window: QuietHoursWindowInput,
  ): Promise<QuietHours> {
    return this.tenantDb.runAs(userId, async (tx) => {
      const [row] = await tx
        .insert(quietHours)
        .values({ userId, ...window })
        .onConflictDoUpdate({
          target: quietHours.userId,
          set: { ...window, updatedAt: new Date() },
        })
        .returning();

      return row;
    });
  }

  /** Delete the owner's window. Clearing an absent window succeeds. */
  async clearForOwner(userId: string): Promise<void> {
    await this.tenantDb.runAs(userId, async (tx) => {
      await tx.delete(quietHours).where(eq(quietHours.userId, userId));
    });
  }
}
