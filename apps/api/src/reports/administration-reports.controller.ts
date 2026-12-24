import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

import { AdministrationAccessGuard } from '../auth/administration-access.guard';
import {
  AdministrationReportPageResponse,
  ListReportsQueryDto,
} from './dto/reports.dto';
import { ReportsService } from './listing/reports.service';

/** The reports of all owners. Read-only: only the owner deletes a report. */
@ApiTags('reports')
@ApiBearerAuth('bearer')
@ApiCookieAuth('cookie')
@UseGuards(AdministrationAccessGuard)
@Controller('api/v1/administration/reports')
export class AdministrationReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get()
  @ApiOperation({ operationId: 'listAdministrationReports' })
  @ApiOkResponse({ type: AdministrationReportPageResponse })
  @ApiBadRequestResponse({ description: 'Malformed type, cursor, or limit' })
  @ApiForbiddenResponse({ description: 'Administration access is required' })
  @ApiUnauthorizedResponse()
  listAdministrationReports(
    @Query() query: ListReportsQueryDto,
  ): Promise<AdministrationReportPageResponse> {
    return this.reports.listAll(query);
  }
}
