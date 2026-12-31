import {
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';

import { TenantDbService, type TenantRunner } from '../../db/tenant-db.service';
import {
  InstanceConfigService,
  type InstanceConfigReader,
} from '../../instance-config/instance-config.service';
import type {
  TelegramChannelResponse,
  TelegramLinkCodeResponse,
} from '../dto/telegram.dto';
import { readBot } from '../ingress/bot-state';
import { TelegramLinksRepository } from './telegram-links.repository';

/** What an owner sees and changes of their own Telegram link. */
@Injectable()
export class TelegramLinksService {
  constructor(
    @Inject(TenantDbService)
    private readonly tenantDb: TenantRunner,
    @Inject(InstanceConfigService)
    private readonly instanceConfig: InstanceConfigReader,
  ) {}

  async read(ownerUserId: string): Promise<TelegramChannelResponse> {
    const botId = this.instanceConfig.config.channels.telegram?.botId;

    if (botId === undefined)
      return { available: false, botUsername: null, link: null };

    return this.tenantDb.runAs(ownerUserId, async (tx) => {
      const link = await new TelegramLinksRepository(tx, ownerUserId).find();
      const bot = await readBot(tx, botId);

      return {
        available: true,
        botUsername: bot?.username ?? null,
        link: link
          ? { displayName: link.displayName, createdAt: link.createdAt }
          : null,
      };
    });
  }

  async createCode(ownerUserId: string): Promise<TelegramLinkCodeResponse> {
    const botId = this.instanceConfig.config.channels.telegram?.botId;

    if (botId === undefined) throw channelNotReady();

    return this.tenantDb.runAs(ownerUserId, async (tx) => {
      const { code, expiresAt } = await new TelegramLinksRepository(
        tx,
        ownerUserId,
      ).createCode(new Date());

      const bot = await readBot(tx, botId);

      if (bot === undefined) throw channelNotReady();

      return {
        url: `https://t.me/${encodeURIComponent(bot.username)}?start=${code}`,
        expiresAt,
      };
    });
  }

  async unlink(ownerUserId: string): Promise<void> {
    await this.tenantDb.runAs(ownerUserId, (tx) =>
      new TelegramLinksRepository(tx, ownerUserId).unlink(),
    );
  }
}

const channelNotReady = () =>
  new ServiceUnavailableException('The Telegram channel is not ready');
