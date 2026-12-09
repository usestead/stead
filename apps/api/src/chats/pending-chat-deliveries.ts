import { Inject, Injectable } from '@nestjs/common';
import type { Db } from '../db/tenant-db.service';
import { BashMonitorRunService } from '../runs/bash-monitor-run.service';
import {
  ChatDeliveriesRepository,
  type ChatDeliveryView,
} from './chat-deliveries.repository';

@Injectable()
export class PendingChatDeliveries {
  constructor(
    @Inject(BashMonitorRunService)
    private readonly monitors: Pick<BashMonitorRunService, 'pendingSources'>,
  ) {}

  async list(
    tx: Db,
    chatId: string,
    userId: string,
  ): Promise<Array<ChatDeliveryView>> {
    const views = await new ChatDeliveriesRepository(tx).listPendingViews(
      chatId,
      userId,
    );

    if (!views.some(({ item }) => item.producer === 'monitor')) return views;

    const sources = await this.monitors.pendingSources(tx, {
      chatId,
      ownerUserId: userId,
    });

    return views.flatMap((view) => {
      if (view.item.producer !== 'monitor') return [view];
      const monitor = sources?.get(view.item.id);

      return monitor === undefined ? [] : [{ ...view, monitor }];
    });
  }
}
