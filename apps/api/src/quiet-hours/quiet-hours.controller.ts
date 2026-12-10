import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Put,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCookieAuth,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/auth-context';
import {
  QuietHoursResponse,
  SetQuietHoursDto,
  toQuietHoursResponse,
} from './dto/quiet-hours.dto';
import { QuietHoursService } from './window/quiet-hours.service';

// The owner is ALWAYS `@CurrentUser()`: no route parameter, query, or body field
// names a user, so a caller has nothing to supply that could target someone
// else's window.
@ApiTags('quiet-hours')
@ApiBearerAuth('bearer')
@ApiCookieAuth('cookie')
@Controller('api/v1/me/quiet-hours')
export class QuietHoursController {
  constructor(private readonly quietHours: QuietHoursService) {}

  @Get()
  @ApiOperation({ operationId: 'getQuietHours' })
  @ApiOkResponse({ type: QuietHoursResponse })
  @ApiUnauthorizedResponse()
  async getQuietHours(
    @CurrentUser() userId: string,
  ): Promise<QuietHoursResponse> {
    return toQuietHoursResponse(await this.quietHours.getForOwner(userId));
  }

  @Put()
  @ApiOperation({ operationId: 'setQuietHours' })
  @ApiOkResponse({ type: QuietHoursResponse })
  @ApiUnauthorizedResponse()
  @ApiUnprocessableEntityResponse({ description: 'The start equals the end.' })
  async setQuietHours(
    @CurrentUser() userId: string,
    @Body() input: SetQuietHoursDto,
  ): Promise<QuietHoursResponse> {
    if (input.startMinute === input.endMinute) {
      throw new UnprocessableEntityException(
        'endMinute must differ from startMinute',
      );
    }

    return toQuietHoursResponse(
      await this.quietHours.setForOwner(userId, {
        startMinute: input.startMinute,
        endMinute: input.endMinute,
      }),
    );
  }

  @Delete()
  @HttpCode(204)
  @ApiOperation({ operationId: 'clearQuietHours' })
  @ApiNoContentResponse()
  @ApiUnauthorizedResponse()
  async clearQuietHours(@CurrentUser() userId: string): Promise<void> {
    await this.quietHours.clearForOwner(userId);
  }
}
