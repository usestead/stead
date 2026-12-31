import {
  Inject,
  Injectable,
  type OnApplicationBootstrap,
} from '@nestjs/common';

import { OwnerSendService } from '../../chats/owner-send.service';
import type { TenantTransactionExecutor } from '../../db/tenant-db.service';
import { QUEUE, type Queue } from '../../queue/queue';
import { TelegramBot } from '../bot-api/telegram-bot';
import { TelegramPoller } from './poller';
import { TELEGRAM_POLL_QUEUE } from './queues';

/**
 * Starts the channel in an API process. A dedicated worker does not load this
 * module, because a message needs the owner admission of the Chats.
 */
@Injectable()
export class TelegramChannelService implements OnApplicationBootstrap {
  constructor(
    @Inject(QUEUE)
    private readonly queue: Pick<
      Queue,
      'enqueue' | 'ensureQueue' | 'consume' | 'schedule' | 'unschedule'
    >,
    @Inject(TelegramBot)
    private readonly bot: Pick<TelegramBot, 'configured' | 'request'>,
    @Inject('DB_DEV')
    private readonly database: TenantTransactionExecutor,
    @Inject(OwnerSendService)
    private readonly ownerSend: Pick<OwnerSendService, 'send' | 'isOpen'>,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const { configured } = this.bot;

    if (configured === undefined) {
      await this.queue.unschedule(TELEGRAM_POLL_QUEUE);

      return;
    }

    await new TelegramPoller(
      this.database,
      this.queue,
      { id: configured.botId, request: (send) => this.bot.request(send) },
      this.ownerSend,
    ).start();
  }
}
