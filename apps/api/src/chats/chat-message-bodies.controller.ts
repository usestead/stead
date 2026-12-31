import { Controller, Get, Inject, Param, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiCookieAuth,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

import { CurrentUser } from '../auth/auth-context';
import {
  MessageContextItemsResponse,
  MessageParamsDto,
  ToolCallBodyQueryDto,
  ToolCallBodyResponse,
  ToolCallParamsDto,
} from './dto/chat-message-bodies.dto';
import { ChatMessageBodiesService } from './inspection/chat-message-bodies.service';

/** The parts of a message that its history entry leaves out. */
@ApiTags('chats')
@ApiBearerAuth('bearer')
@ApiCookieAuth('cookie')
@Controller('api/v1/chats/:chatId/messages/:messageId')
export class ChatMessageBodiesController {
  constructor(
    @Inject(ChatMessageBodiesService)
    private readonly bodies: Pick<
      ChatMessageBodiesService,
      'toolCall' | 'contextItems'
    >,
  ) {}

  @Get('tool-calls/:toolCallId')
  @ApiOperation({ operationId: 'readToolCallBody' })
  @ApiOkResponse({ type: ToolCallBodyResponse })
  @ApiBadRequestResponse({ description: 'Malformed id' })
  @ApiNotFoundResponse({
    description:
      'Chat, message, or tool call not found, not owned, still running, or ' +
      'written by another Run',
  })
  @ApiUnauthorizedResponse()
  async readToolCallBody(
    @CurrentUser() userId: string,
    @Param() { chatId, messageId, toolCallId }: ToolCallParamsDto,
    @Query() { runId }: ToolCallBodyQueryDto,
  ): Promise<ToolCallBodyResponse> {
    return this.bodies.toolCall({
      userId,
      chatId,
      messageId,
      toolCallId,
      runId,
    });
  }

  @Get('context-items')
  @ApiOperation({ operationId: 'listMessageContextItems' })
  @ApiOkResponse({ type: MessageContextItemsResponse })
  @ApiBadRequestResponse({ description: 'Malformed id' })
  @ApiNotFoundResponse({
    description: 'Chat or message not found, not owned, or still running',
  })
  @ApiUnauthorizedResponse()
  async listMessageContextItems(
    @CurrentUser() userId: string,
    @Param() { chatId, messageId }: MessageParamsDto,
  ): Promise<MessageContextItemsResponse> {
    return {
      items: await this.bodies.contextItems({ userId, chatId, messageId }),
    };
  }
}
