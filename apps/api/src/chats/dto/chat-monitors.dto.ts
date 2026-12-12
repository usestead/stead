import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { monitorSourceKinds, monitorStates } from '../../db/schema';
import { monitorDelayReasons } from '../../runs/monitor-run.service';
import { type MonitorInspection } from '../../runs/monitor-source';

export class ChatMonitorResponse {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({
    enum: monitorStates,
    description:
      'Denied means the source is no longer readable. Only the id and state are returned.',
  })
  state!: MonitorInspection['state'];

  @ApiPropertyOptional({ enum: monitorSourceKinds })
  sourceKind?: (typeof monitorSourceKinds)[number];

  @ApiPropertyOptional({ format: 'uuid', description: 'Bash monitors only.' })
  jobId?: string;

  @ApiPropertyOptional({ example: 'job://bash-4' })
  source?: string;

  @ApiPropertyOptional({ type: String, format: 'date-time' })
  expiresAt?: Date;

  @ApiPropertyOptional({ type: String, format: 'date-time', nullable: true })
  observedAt?: Date | null;

  @ApiPropertyOptional({ enum: monitorDelayReasons, nullable: true })
  delayReason?: (typeof monitorDelayReasons)[number] | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  staleReason?: string | null;

  @ApiPropertyOptional({ type: String, format: 'date-time', nullable: true })
  staleSince?: Date | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'The reason of the last gap. It stays after recovery.',
  })
  gapReason?: string | null;

  @ApiPropertyOptional({ type: String, format: 'date-time', nullable: true })
  gapStart?: Date | null;

  @ApiPropertyOptional({ type: String, format: 'date-time', nullable: true })
  gapEnd?: Date | null;

  @ApiPropertyOptional({ type: Boolean })
  stdoutTruncated?: boolean;

  @ApiPropertyOptional({ type: Boolean })
  stderrTruncated?: boolean;
}

export class ChatMonitorsResponse {
  @ApiProperty({ type: () => [ChatMonitorResponse] })
  items!: Array<ChatMonitorResponse>;
}
