import {
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Query,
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
import { ListReportsQueryDto, ReportPageResponse } from './dto/reports.dto';
import { ReportsService } from './listing/reports.service';

@ApiTags('reports')
@ApiBearerAuth('bearer')
@ApiCookieAuth('cookie')
@Controller('api/v1/reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get()
  @ApiOperation({ operationId: 'listReports' })
  @ApiOkResponse({ type: ReportPageResponse })
  @ApiBadRequestResponse({ description: 'Malformed type, cursor, or limit' })
  @ApiUnauthorizedResponse()
  listReports(
    @CurrentUser() userId: string,
    @Query() query: ListReportsQueryDto,
  ): Promise<ReportPageResponse> {
    return this.reports.listOwned(userId, query);
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({ operationId: 'deleteReport' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiNoContentResponse({ description: 'The report was deleted.' })
  @ApiBadRequestResponse({ description: 'Malformed id' })
  @ApiNotFoundResponse({ description: 'Report not found or not owned' })
  @ApiUnauthorizedResponse()
  async deleteReport(
    @CurrentUser() userId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    if (!(await this.reports.deleteOwned(userId, id)))
      throw new NotFoundException('Report not found');
  }
}
