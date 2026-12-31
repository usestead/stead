import { Controller, Delete, Get, HttpCode, Post } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

import { CurrentUser } from '../auth/auth-context';
import {
  TelegramChannelResponse,
  TelegramLinkCodeResponse,
} from './dto/telegram.dto';
import { TelegramLinksService } from './links/telegram-links.service';

// The owner is always `@CurrentUser()`: no route names a user or an account.
@ApiTags('telegram')
@ApiBearerAuth('bearer')
@ApiCookieAuth('cookie')
@Controller('api/v1/me/telegram')
export class TelegramController {
  constructor(private readonly links: TelegramLinksService) {}

  @Get()
  @ApiOperation({ operationId: 'getTelegramChannel' })
  @ApiOkResponse({ type: TelegramChannelResponse })
  @ApiUnauthorizedResponse()
  getTelegramChannel(
    @CurrentUser() userId: string,
  ): Promise<TelegramChannelResponse> {
    return this.links.read(userId);
  }

  @Post('link-codes')
  @ApiOperation({ operationId: 'createTelegramLinkCode' })
  @ApiCreatedResponse({ type: TelegramLinkCodeResponse })
  @ApiUnauthorizedResponse()
  @ApiServiceUnavailableResponse({
    description: 'No bot is configured, or Stead has not reached Telegram yet.',
  })
  createTelegramLinkCode(
    @CurrentUser() userId: string,
  ): Promise<TelegramLinkCodeResponse> {
    return this.links.createCode(userId);
  }

  @Delete('link')
  @HttpCode(204)
  @ApiOperation({ operationId: 'deleteTelegramLink' })
  @ApiNoContentResponse()
  @ApiUnauthorizedResponse()
  async deleteTelegramLink(@CurrentUser() userId: string): Promise<void> {
    await this.links.unlink(userId);
  }
}
