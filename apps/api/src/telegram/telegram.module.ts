import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { ChatsModule } from '../chats/chats.module';
import { QueueModule } from '../queue/queue.module';
import { ToolPermissionPolicyModule } from '../tools/permission-policy.module';
import { TelegramBot } from './bot-api/telegram-bot';
import { TelegramChannelService } from './ingress/telegram-channel.service';
import { TelegramLinksService } from './links/telegram-links.service';
import { TelegramReplyWorker } from './replies/telegram-reply.worker';
import { TelegramController } from './telegram.controller';

@Module({
  imports: [AuthModule, ChatsModule, QueueModule, ToolPermissionPolicyModule],
  controllers: [TelegramController],
  providers: [
    TelegramBot,
    TelegramChannelService,
    TelegramLinksService,
    TelegramReplyWorker,
  ],
})
export class TelegramModule {}
