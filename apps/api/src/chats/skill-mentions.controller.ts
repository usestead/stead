import { Controller, Get, Inject, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiCookieAuth,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';

import { CurrentUser } from '../auth/auth-context';
import {
  ListSkillMentionsQueryDto,
  SkillMentionCollectionResponse,
} from './dto/skill-mentions.dto';
import { SkillMentionsService } from './inspection/skill-mentions.service';

const SKILL_MENTIONS_RATE_LIMIT_PER_MINUTE = 30;

/**
 * The skills an owner can mention in one Chat. It is under `skills` and lives
 * in this module, because it loads the Chat and its Workspace binding.
 */
@ApiTags('skills')
@ApiBearerAuth('bearer')
@ApiCookieAuth('cookie')
@Controller('api/v1/skills/mentions')
export class SkillMentionsController {
  constructor(
    @Inject(SkillMentionsService)
    private readonly mentions: Pick<SkillMentionsService, 'list'>,
  ) {}

  // A list for a bound Chat reads a Machine, so it has the ceiling of the git
  // state route.
  @Throttle({
    default: { ttl: 60_000, limit: SKILL_MENTIONS_RATE_LIMIT_PER_MINUTE },
  })
  @Get()
  @ApiOperation({
    operationId: 'listSkillMentions',
    summary: 'List the skills that a mention can load',
  })
  @ApiOkResponse({ type: SkillMentionCollectionResponse })
  @ApiBadRequestResponse({ description: 'Malformed chatId (not a UUID)' })
  @ApiNotFoundResponse({ description: 'Chat not found or not owned' })
  @ApiUnauthorizedResponse()
  @ApiTooManyRequestsResponse({ description: 'Too many skill mention reads' })
  listSkillMentions(
    @CurrentUser() userId: string,
    @Query() query: ListSkillMentionsQueryDto,
  ): Promise<SkillMentionCollectionResponse> {
    return this.mentions.list(userId, query.chatId);
  }
}
