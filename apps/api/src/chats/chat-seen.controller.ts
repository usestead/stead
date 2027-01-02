import {
  Body,
  Controller,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Put,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiCookieAuth,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

import { CurrentUser } from '../auth/auth-context';
import { TenantDbService, type TenantRunner } from '../db/tenant-db.service';
import { ChatSeenMarkersRepository } from './chat-seen-markers.repository';
import { MarkChatSeenDto } from './dto/chat-seen.dto';

/** What the owner has seen of a Chat (unseen-chat-outcomes). */
@ApiTags('chats')
@ApiBearerAuth('bearer')
@ApiCookieAuth('cookie')
@Controller('api/v1/chats/:id/seen')
export class ChatSeenController {
  constructor(
    @Inject(TenantDbService)
    private readonly tenantDb: TenantRunner,
  ) {}

  @Put()
  @ApiOperation({ operationId: 'markChatSeen' })
  @HttpCode(204)
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiNoContentResponse({
    description:
      'The Run is seen, or it is not the ended latest turn Run of the Chat and nothing changed.',
  })
  @ApiBadRequestResponse({ description: 'Malformed chat id or runId' })
  @ApiNotFoundResponse({
    description: 'Chat not found, not owned, or it holds no such Run',
  })
  @ApiUnauthorizedResponse()
  async markSeen(
    @CurrentUser() userId: string,
    @Param('id', ParseUUIDPipe) chatId: string,
    @Body() input: MarkChatSeenDto,
  ): Promise<void> {
    const found = await this.tenantDb.runAs(userId, (tx) =>
      new ChatSeenMarkersRepository(tx).markSeen(userId, chatId, input.runId),
    );

    if (!found) {
      throw new NotFoundException(`Run ${input.runId} not found`);
    }
  }
}
