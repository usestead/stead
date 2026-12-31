import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiUnprocessableEntityResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Response } from 'express';

import { CurrentUser } from '../auth/auth-context';
import {
  AddChatLinkDto,
  ChatLinkResponse,
  ChatLinksResponse,
} from './dto/chat-links.dto';
import { ChatLinksService } from './owner/chat-links.service';

@ApiTags('chats')
@ApiBearerAuth('bearer')
@ApiCookieAuth('cookie')
@Controller('api/v1/chats/:chatId/links')
export class ChatLinksController {
  constructor(
    @Inject(ChatLinksService)
    private readonly links: Pick<ChatLinksService, 'list' | 'add' | 'remove'>,
  ) {}

  @Get()
  @ApiOperation({ operationId: 'listChatLinks' })
  @ApiParam({ name: 'chatId', format: 'uuid' })
  @ApiOkResponse({ type: ChatLinksResponse })
  @ApiBadRequestResponse({ description: 'Malformed chat id' })
  @ApiNotFoundResponse({ description: 'Chat not found or not owned' })
  @ApiUnauthorizedResponse()
  async listChatLinks(
    @CurrentUser() userId: string,
    @Param('chatId', ParseUUIDPipe) chatId: string,
  ): Promise<ChatLinksResponse> {
    return { items: await this.links.list({ chatId, ownerUserId: userId }) };
  }

  @Post()
  @ApiOperation({ operationId: 'addChatLink' })
  @ApiParam({ name: 'chatId', format: 'uuid' })
  @ApiCreatedResponse({ type: ChatLinkResponse, description: 'A new link.' })
  @ApiOkResponse({
    type: ChatLinkResponse,
    description: 'The Chat already had the link; it is unchanged.',
  })
  @ApiBadRequestResponse({ description: 'Malformed id or body' })
  @ApiUnprocessableEntityResponse({
    description: 'Not a pull request or merge request URL (`invalid_path`)',
  })
  @ApiConflictResponse({
    description:
      'The Chat holds 50 links (`limit`) or is archived (`archived`)',
  })
  @ApiNotFoundResponse({ description: 'Chat not found or not owned' })
  @ApiUnauthorizedResponse()
  async addChatLink(
    @CurrentUser() userId: string,
    @Param('chatId', ParseUUIDPipe) chatId: string,
    @Body() input: AddChatLinkDto,
    @Res({ passthrough: true }) response: Pick<Response, 'status'>,
  ): Promise<ChatLinkResponse> {
    const { created, link } = await this.links.add(
      { chatId, ownerUserId: userId },
      input.url,
    );

    response.status(created ? HttpStatus.CREATED : HttpStatus.OK);

    return link;
  }

  @Delete(':linkId')
  @HttpCode(204)
  @ApiOperation({ operationId: 'removeChatLink' })
  @ApiParam({ name: 'chatId', format: 'uuid' })
  @ApiParam({ name: 'linkId', format: 'uuid' })
  @ApiNoContentResponse({ description: 'The link was removed.' })
  @ApiBadRequestResponse({ description: 'Malformed id' })
  @ApiConflictResponse({ description: 'The Chat is archived (`archived`)' })
  @ApiNotFoundResponse({ description: 'Chat or link not found in this Chat' })
  @ApiUnauthorizedResponse()
  async removeChatLink(
    @CurrentUser() userId: string,
    @Param('chatId', ParseUUIDPipe) chatId: string,
    @Param('linkId', ParseUUIDPipe) linkId: string,
  ): Promise<void> {
    await this.links.remove({ chatId, ownerUserId: userId }, linkId);
  }
}
