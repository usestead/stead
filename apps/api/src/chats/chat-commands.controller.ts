import { Controller, Get } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCookieAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

import { CHAT_COMMANDS } from './commands/chat-command-table';
import { ChatCommandCollectionResponse } from './dto/chat-commands.dto';

/** The commands that a send to an existing Chat can run. */
@ApiTags('chats')
@ApiBearerAuth('bearer')
@ApiCookieAuth('cookie')
@Controller('api/v1/commands')
export class ChatCommandsController {
  @Get()
  @ApiOperation({
    operationId: 'listChatCommands',
    summary: 'List the commands that a message can run',
  })
  @ApiOkResponse({ type: ChatCommandCollectionResponse })
  @ApiUnauthorizedResponse()
  listChatCommands(): ChatCommandCollectionResponse {
    return { items: [...CHAT_COMMANDS] };
  }
}
