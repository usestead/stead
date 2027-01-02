import { Inject, Injectable } from '@nestjs/common';

import {
  InstanceConfigService,
  type InstanceConfigReader,
} from '../../instance-config/instance-config.service';
import { TOOL_PERMISSION_POLICY } from '../../tools/permission-policy.module';
import type { CompiledPolicy } from '../../tools/permissions';
import { createAddressAdmission } from '../../web/admission';
import { createApiFetch } from '../../web/api-fetch';
import { createTelegramClient, type TelegramClient } from './client';

/** The configured bot, and a session for each request to it. */
@Injectable()
export class TelegramBot {
  constructor(
    @Inject(InstanceConfigService)
    private readonly instanceConfig: InstanceConfigReader & {
      productUserAgent: string;
    },
    @Inject(TOOL_PERMISSION_POLICY)
    private readonly policy: CompiledPolicy,
  ) {}

  get configured() {
    return this.instanceConfig.config.channels.telegram;
  }

  /** The request has no owner: the instance policy judges its addresses. */
  async request<T>(send: (client: TelegramClient) => Promise<T>): Promise<T> {
    const bot = this.configured;

    if (bot === undefined) throw new Error('No Telegram bot is configured.');

    const session = createApiFetch({
      origin: bot.apiOrigin,
      userAgent: this.instanceConfig.productUserAgent,
      admitAddress: createAddressAdmission({ permissionPolicy: this.policy }),
    });

    try {
      return await send(createTelegramClient(bot, session.fetch));
    } finally {
      session.dispose();
    }
  }
}
