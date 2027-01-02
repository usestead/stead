import {
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  ParseUUIDPipe,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiCookieAuth,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

import { CurrentUser } from '../auth/auth-context';
import { TenantDbService, type TenantRunner } from '../db/tenant-db.service';
import { ChatsRepository } from './chats-repository';
import { SubagentsResponse, toSubagentResponse } from './dto/subagents.dto';
import { SubagentsRepository } from './subagents.repository';

/** The subagents of a Chat (subagents D6), which the Chat list leaves out. */
@ApiTags('chats')
@ApiBearerAuth('bearer')
@ApiCookieAuth('cookie')
@Controller('api/v1/chats/:chatId/subagents')
export class SubagentsController {
  constructor(
    @Inject(TenantDbService)
    private readonly tenantDb: TenantRunner,
  ) {}

  @Get()
  @ApiOperation({ operationId: 'listSubagents' })
  @ApiParam({ name: 'chatId', format: 'uuid' })
  @ApiOkResponse({ type: SubagentsResponse })
  @ApiBadRequestResponse({ description: 'Malformed chat id' })
  @ApiNotFoundResponse({ description: 'Chat not found or not owned' })
  @ApiUnauthorizedResponse()
  async listSubagents(
    @CurrentUser() userId: string,
    @Param('chatId', ParseUUIDPipe) chatId: string,
  ): Promise<SubagentsResponse> {
    const subagents = await this.tenantDb.runAs(userId, async (tx) =>
      (await new ChatsRepository(tx).findById(chatId, userId))
        ? new SubagentsRepository(tx).list(chatId, userId)
        : undefined,
    );

    if (subagents === undefined) {
      throw new NotFoundException(`Chat ${chatId} not found`);
    }

    return { items: subagents.map(toSubagentResponse) };
  }
}
