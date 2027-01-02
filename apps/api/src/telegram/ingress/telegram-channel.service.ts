import {
  Inject,
  Injectable,
  type OnApplicationBootstrap,
} from '@nestjs/common';

import type { TenantTransactionExecutor } from '../../db/tenant-db.service';
import {
  InstanceConfigService,
  type InstanceConfigReader,
} from '../../instance-config/instance-config.service';
import { QUEUE, type Queue } from '../../queue/queue';
import { TOOL_PERMISSION_POLICY } from '../../tools/permission-policy.module';
import type { CompiledPolicy } from '../../tools/permissions';
import { createAddressAdmission } from '../../web/admission';
import { createApiFetch } from '../../web/api-fetch';
import { createTelegramClient, type TelegramClient } from '../bot-api/client';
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
    @Inject(InstanceConfigService)
    private readonly instanceConfig: InstanceConfigReader & {
      productUserAgent: string;
    },
    @Inject(TOOL_PERMISSION_POLICY)
    private readonly policy: CompiledPolicy,
    @Inject('DB_DEV')
    private readonly database: TenantTransactionExecutor,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const { telegram } = this.instanceConfig.config.channels;

    if (telegram === undefined) {
      await this.queue.unschedule(TELEGRAM_POLL_QUEUE);

      return;
    }

    await new TelegramPoller(
      this.database,
      this.queue,
      telegram.botId,
      (send) => this.request(telegram, send),
    ).start();
  }

  /** The request is ownerless: the instance policy judges its addresses. */
  private async request<T>(
    telegram: { readonly token: string; readonly apiOrigin: string },
    send: (client: TelegramClient) => Promise<T>,
  ): Promise<T> {
    const session = createApiFetch({
      origin: telegram.apiOrigin,
      userAgent: this.instanceConfig.productUserAgent,
      admitAddress: createAddressAdmission({ permissionPolicy: this.policy }),
    });

    try {
      return await send(createTelegramClient(telegram, session.fetch));
    } finally {
      session.dispose();
    }
  }
}
