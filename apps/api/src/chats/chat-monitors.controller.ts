import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiCookieAuth,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

import { CurrentUser } from '../auth/auth-context';
import { MonitorService } from '../runs/monitor.service';
import { ChatMonitorsResponse } from './dto/chat-monitors.dto';

@ApiTags('chats')
@ApiBearerAuth('bearer')
@ApiCookieAuth('cookie')
@Controller('api/v1/chats/:chatId/monitors')
export class ChatMonitorsController {
  constructor(
    @Inject(MonitorService)
    private readonly monitors: Pick<MonitorService, 'inspect' | 'stop'>,
  ) {}

  @Get()
  @ApiOperation({ operationId: 'listChatMonitors' })
  @ApiParam({ name: 'chatId', format: 'uuid' })
  @ApiOkResponse({ type: ChatMonitorsResponse })
  @ApiBadRequestResponse({ description: 'Malformed chat id' })
  @ApiNotFoundResponse({ description: 'Chat not found or not owned' })
  @ApiUnauthorizedResponse()
  async listChatMonitors(
    @CurrentUser() userId: string,
    @Param('chatId', ParseUUIDPipe) chatId: string,
  ): Promise<ChatMonitorsResponse> {
    return {
      items: await this.monitors.inspect({ chatId, ownerUserId: userId }),
    };
  }

  @Delete(':monitorId')
  @HttpCode(204)
  @ApiOperation({ operationId: 'stopChatMonitor' })
  @ApiParam({ name: 'chatId', format: 'uuid' })
  @ApiParam({ name: 'monitorId', format: 'uuid' })
  @ApiNoContentResponse({
    description: 'The monitor stopped. Its source was not stopped.',
  })
  @ApiBadRequestResponse({ description: 'Malformed id' })
  @ApiNotFoundResponse({ description: 'Active monitor not found in this Chat' })
  @ApiUnauthorizedResponse()
  async stopChatMonitor(
    @CurrentUser() userId: string,
    @Param('chatId', ParseUUIDPipe) chatId: string,
    @Param('monitorId', ParseUUIDPipe) monitorId: string,
  ): Promise<void> {
    await this.monitors.stop({ chatId, ownerUserId: userId }, monitorId);
  }
}
