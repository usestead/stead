import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { ChatLinksController } from './chat-links.controller';
import { ChatLinksService } from './owner/chat-links.service';

@Module({
  imports: [AuthModule],
  controllers: [ChatLinksController],
  providers: [ChatLinksService],
})
export class ChatLinksModule {}
