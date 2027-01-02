import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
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
import {
  ChangeScheduleDto,
  ChatSchedulesResponse,
  OwnedSchedulesResponse,
  ScheduleResponse,
} from './dto/schedules.dto';
import { SchedulesService } from './owner/schedules.service';

@ApiTags('schedules')
@ApiBearerAuth('bearer')
@ApiCookieAuth('cookie')
@Controller('api/v1')
export class SchedulesController {
  constructor(
    @Inject(SchedulesService)
    private readonly schedules: Pick<
      SchedulesService,
      'listOfChat' | 'listOwned' | 'setPaused' | 'remove'
    >,
  ) {}

  @Get('chats/:chatId/schedules')
  @ApiOperation({ operationId: 'listChatSchedules' })
  @ApiParam({ name: 'chatId', format: 'uuid' })
  @ApiOkResponse({ type: ChatSchedulesResponse })
  @ApiBadRequestResponse({ description: 'Malformed chat id' })
  @ApiNotFoundResponse({ description: 'Chat not found or not owned' })
  @ApiUnauthorizedResponse()
  async listChatSchedules(
    @CurrentUser() userId: string,
    @Param('chatId', ParseUUIDPipe) chatId: string,
  ): Promise<ChatSchedulesResponse> {
    return { items: await this.schedules.listOfChat(chatId, userId) };
  }

  @Get('schedules')
  @ApiOperation({ operationId: 'listSchedules' })
  @ApiOkResponse({ type: OwnedSchedulesResponse })
  @ApiUnauthorizedResponse()
  async listSchedules(
    @CurrentUser() userId: string,
  ): Promise<OwnedSchedulesResponse> {
    return { items: await this.schedules.listOwned(userId) };
  }

  @Patch('schedules/:scheduleId')
  @ApiOperation({ operationId: 'changeSchedule' })
  @ApiParam({ name: 'scheduleId', format: 'uuid' })
  @ApiOkResponse({ type: ScheduleResponse })
  @ApiBadRequestResponse({ description: 'Malformed id or body' })
  @ApiConflictResponse({
    description: 'A resume in an archived Chat (`archived`)',
  })
  @ApiNotFoundResponse({ description: 'Schedule not found or not owned' })
  @ApiUnauthorizedResponse()
  changeSchedule(
    @CurrentUser() userId: string,
    @Param('scheduleId', ParseUUIDPipe) scheduleId: string,
    @Body() input: ChangeScheduleDto,
  ): Promise<ScheduleResponse> {
    return this.schedules.setPaused(scheduleId, userId, input.paused);
  }

  @Delete('schedules/:scheduleId')
  @HttpCode(204)
  @ApiOperation({ operationId: 'deleteSchedule' })
  @ApiParam({ name: 'scheduleId', format: 'uuid' })
  @ApiNoContentResponse({ description: 'The schedule was deleted.' })
  @ApiBadRequestResponse({ description: 'Malformed id' })
  @ApiNotFoundResponse({ description: 'Schedule not found or not owned' })
  @ApiUnauthorizedResponse()
  async deleteSchedule(
    @CurrentUser() userId: string,
    @Param('scheduleId', ParseUUIDPipe) scheduleId: string,
  ): Promise<void> {
    await this.schedules.remove(scheduleId, userId);
  }
}
