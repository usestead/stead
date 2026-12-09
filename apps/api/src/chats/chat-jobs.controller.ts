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
  ApiExtraModels,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

import { BashMonitorRunService } from '../runs/bash-monitor-run.service';
import { CurrentUser } from '../auth/auth-context';
import { ChatJobsService } from './inspection/chat-jobs.service';
import {
  CHAT_JOB_OUTPUT_RESPONSE_MODELS,
  CHAT_JOB_OUTPUT_RESPONSE_SCHEMA,
  ChangeChatJobDto,
  type ChatJobOutputResponse,
  ChatJobResponse,
  ChatJobMonitorsResponse,
  ChatJobsResponse,
  toChatJobResponse,
} from './dto/chat-jobs.dto';

@ApiTags('chats')
@ApiBearerAuth('bearer')
@ApiCookieAuth('cookie')
@Controller('api/v1/chats/:chatId/jobs')
export class ChatJobsController {
  constructor(
    @Inject(ChatJobsService)
    private readonly jobs: Pick<ChatJobsService, 'list' | 'stop' | 'output'>,
    @Inject(BashMonitorRunService)
    private readonly monitors: Pick<BashMonitorRunService, 'inspect' | 'stop'>,
  ) {}

  @Get()
  @ApiOperation({ operationId: 'listChatJobs' })
  @ApiParam({ name: 'chatId', format: 'uuid' })
  @ApiOkResponse({
    type: ChatJobsResponse,
    description: 'The jobs of the Chat, the live jobs first.',
  })
  @ApiBadRequestResponse({ description: 'Malformed chat id (not a UUID)' })
  @ApiNotFoundResponse({ description: 'Chat not found or not owned' })
  @ApiUnauthorizedResponse()
  async listChatJobs(
    @CurrentUser() userId: string,
    @Param('chatId', ParseUUIDPipe) chatId: string,
  ): Promise<ChatJobsResponse> {
    const items = await this.jobs.list(chatId, userId);

    return { items: items.map(toChatJobResponse) };
  }

  @Get('monitors')
  @ApiOperation({ operationId: 'listChatJobMonitors' })
  @ApiParam({ name: 'chatId', format: 'uuid' })
  @ApiOkResponse({ type: ChatJobMonitorsResponse })
  @ApiBadRequestResponse({ description: 'Malformed chat id' })
  @ApiNotFoundResponse({ description: 'Chat not found or not owned' })
  @ApiUnauthorizedResponse()
  async listChatJobMonitors(
    @CurrentUser() userId: string,
    @Param('chatId', ParseUUIDPipe) chatId: string,
  ): Promise<ChatJobMonitorsResponse> {
    return {
      items: await this.monitors.inspect({ chatId, ownerUserId: userId }),
    };
  }

  @Delete('monitors/:monitorId')
  @HttpCode(204)
  @ApiOperation({ operationId: 'stopChatJobMonitor' })
  @ApiParam({ name: 'chatId', format: 'uuid' })
  @ApiParam({ name: 'monitorId', format: 'uuid' })
  @ApiNoContentResponse({
    description: 'The monitor stopped. Its Bash job was not stopped.',
  })
  @ApiBadRequestResponse({ description: 'Malformed id' })
  @ApiNotFoundResponse({ description: 'Active monitor not found in this Chat' })
  @ApiUnauthorizedResponse()
  async stopChatJobMonitor(
    @CurrentUser() userId: string,
    @Param('chatId', ParseUUIDPipe) chatId: string,
    @Param('monitorId', ParseUUIDPipe) monitorId: string,
  ): Promise<void> {
    await this.monitors.stop({ chatId, ownerUserId: userId }, monitorId);
  }

  @Get(':jobId/output')
  @ApiOperation({ operationId: 'readChatJobOutput' })
  @ApiParam({ name: 'chatId', format: 'uuid' })
  @ApiParam({ name: 'jobId', format: 'uuid' })
  @ApiExtraModels(...CHAT_JOB_OUTPUT_RESPONSE_MODELS)
  @ApiOkResponse({
    schema: CHAT_JOB_OUTPUT_RESPONSE_SCHEMA,
    description: 'The stored outputs of a settled job, each up to 64 KiB.',
  })
  @ApiBadRequestResponse({ description: 'Malformed id' })
  @ApiNotFoundResponse({ description: 'Chat or job not found, or not owned' })
  @ApiConflictResponse({ description: 'The job is still running' })
  @ApiUnauthorizedResponse()
  async readChatJobOutput(
    @CurrentUser() userId: string,
    @Param('chatId', ParseUUIDPipe) chatId: string,
    @Param('jobId', ParseUUIDPipe) jobId: string,
  ): Promise<ChatJobOutputResponse> {
    return this.jobs.output(chatId, jobId, userId);
  }

  @Patch(':jobId')
  @ApiOperation({ operationId: 'stopChatJob' })
  @ApiParam({ name: 'chatId', format: 'uuid' })
  @ApiParam({ name: 'jobId', format: 'uuid' })
  @ApiOkResponse({
    type: ChatJobResponse,
    description:
      'The job after the request. A running job carries the recorded stop ' +
      'request; a job that the owner already stopped is returned as it is.',
  })
  @ApiBadRequestResponse({ description: 'Malformed id, or a state to set' })
  @ApiNotFoundResponse({ description: 'Chat or job not found, or not owned' })
  @ApiConflictResponse({
    description: 'The job settled in a state other than an owner stop',
  })
  @ApiUnauthorizedResponse()
  async stopChatJob(
    @CurrentUser() userId: string,
    @Param('chatId', ParseUUIDPipe) chatId: string,
    @Param('jobId', ParseUUIDPipe) jobId: string,
    @Body() _input: ChangeChatJobDto,
  ): Promise<ChatJobResponse> {
    return toChatJobResponse(await this.jobs.stop(chatId, jobId, userId));
  }
}
