import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { QueueModule } from '../queue/queue.module';
import { ToolPermissionPolicyModule } from '../tools/permission-policy.module';
import { TelegramChannelService } from './ingress/telegram-channel.service';
import { TelegramLinksService } from './links/telegram-links.service';
import { TelegramController } from './telegram.controller';

@Module({
  imports: [AuthModule, QueueModule, ToolPermissionPolicyModule],
  controllers: [TelegramController],
  providers: [TelegramChannelService, TelegramLinksService],
})
export class TelegramModule {}
