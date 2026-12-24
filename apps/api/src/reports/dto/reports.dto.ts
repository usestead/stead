import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';

import { reportTypes, type ReportType } from '../../db/schema';

const REPORT_PAGE_DEFAULT_LIMIT = 25;
const REPORT_PAGE_MAX_LIMIT = 100;

export class ListReportsQueryDto {
  @ApiPropertyOptional({
    enum: reportTypes,
    enumName: 'ReportType',
    description: 'Return only reports of this type.',
  })
  @IsOptional()
  @IsIn(reportTypes)
  type?: ReportType;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      "Cursor: return only reports older than this id, i.e. the previous page's `nextCursor`.",
  })
  @IsOptional()
  @IsUUID()
  before?: string;

  @ApiPropertyOptional({
    type: 'integer',
    minimum: 1,
    maximum: REPORT_PAGE_MAX_LIMIT,
    default: REPORT_PAGE_DEFAULT_LIMIT,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(REPORT_PAGE_MAX_LIMIT)
  limit: number = REPORT_PAGE_DEFAULT_LIMIT;
}

/** One of the owner's reports, with the Chat and turn it came from. */
export class ReportResponse {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: reportTypes, enumName: 'ReportType' })
  type!: ReportType;

  @ApiProperty({
    description: 'What the assistant observed. Plain text, never markup.',
  })
  description!: string;

  @ApiProperty({ description: 'The model that wrote the report.' })
  modelId!: string;

  @ApiProperty()
  steadVersion!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ format: 'uuid' })
  chatId!: string;

  @ApiProperty({ type: String, nullable: true })
  chatTitle!: string | null;

  @ApiProperty({
    type: 'integer',
    nullable: true,
    description:
      'The sequence of the message the Run answered when it recorded the report; null when that message is gone.',
  })
  messageSequence!: number | null;
}

export class ReportTypeCount {
  @ApiProperty({ enum: reportTypes, enumName: 'ReportType' })
  type!: ReportType;

  @ApiProperty({ type: 'integer', minimum: 1 })
  count!: number;
}

/** One newest-first page of the owner's reports. */
export class ReportPageResponse {
  @ApiProperty({ type: [ReportResponse] })
  items!: Array<ReportResponse>;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'The `before` of the next page; null on the last page.',
  })
  nextCursor!: string | null;

  @ApiProperty({
    type: [ReportTypeCount],
    description:
      'How many reports of each type exist, whatever the page and filter. A type without reports is absent.',
  })
  counts!: Array<ReportTypeCount>;
}
