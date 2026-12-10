import { Inject, Injectable, NotFoundException } from '@nestjs/common';

import { ChatsRepository } from '../chats/chats-repository';
import { TenantDbService, type TenantRunner } from '../db/tenant-db.service';
import { MonitorRegistry } from './monitor-registry';
import { MonitorRunService } from './monitor-run.service';
import type { MonitorInspection, MonitorScope } from './monitor-source';
import { MonitorStore } from './monitor-store';

/** The Owner's inspect and stop over every source's monitors. */
@Injectable()
export class MonitorService {
  constructor(
    @Inject(TenantDbService)
    private readonly tenantDb: TenantRunner,
    @Inject(MonitorRegistry)
    private readonly registry: Pick<
      MonitorRegistry,
      'expireDue' | 'inspect' | 'stop'
    >,
    @Inject(MonitorRunService)
    private readonly runs: Pick<MonitorRunService, 'inspectionDelay'>,
  ) {}

  async inspect(scope: MonitorScope): Promise<Array<MonitorInspection>> {
    return this.tenantDb.runAs(scope.ownerUserId, async (tx) => {
      const chat = await new ChatsRepository(tx).lock(
        scope.chatId,
        scope.ownerUserId,
      );

      if (!chat) throw new NotFoundException('Chat not found');

      await this.registry.expireDue(tx, scope);

      const rows = await new MonitorStore(tx).list(scope);

      if (!rows.length) return [];

      const now = new Date();

      const delay = rows.some(
        ({ eligibleAt }) => eligibleAt !== null && eligibleAt <= now,
      )
        ? await this.runs.inspectionDelay(tx, chat, now)
        : null;

      return this.registry.inspect(tx, rows, now, delay);
    });
  }

  async stop(scope: MonitorScope, id: string): Promise<void> {
    const stopped = await this.tenantDb.runAs(scope.ownerUserId, (tx) =>
      this.registry.stop(tx, scope, id),
    );

    if (!stopped) throw new NotFoundException('Active monitor not found');
  }
}
