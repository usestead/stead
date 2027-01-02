import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean } from 'class-validator';

import { scheduleProblems, type ScheduleProblem } from '../../db/schema';

export class ChangeScheduleDto {
  @ApiProperty({
    description:
      'True pauses the schedule. False resumes it: a cron schedule goes on at its first planned time after now, and a time that passed during the pause is due at once. The current value changes nothing.',
  })
  @IsBoolean()
  paused!: boolean;
}

export class ScheduleResponse {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 1, description: 'Its number, unique in its Chat.' })
  number!: number;

  @ApiProperty({ format: 'uuid' })
  chatId!: string;

  @ApiProperty({
    description: 'Model-authored text: render it as plain text.',
  })
  title!: string;

  @ApiProperty({
    description:
      'The instruction for the Run. Model-authored text: render it as plain text.',
  })
  prompt!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '2027-01-08T15:00',
    description:
      'The local time in `timeZone` of a schedule that fires one time, else null.',
  })
  at!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '0 8 * * 1-5',
    description: 'A cron expression of five fields in `timeZone`, else null.',
  })
  cron!: string | null;

  @ApiProperty({ example: 'Europe/Madrid', description: 'An IANA zone.' })
  timeZone!: string;

  @ApiProperty({
    type: String,
    format: 'date-time',
    description: 'The next planned time. One that passed is still due.',
  })
  nextAt!: Date;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  pausedAt!: Date | null;

  @ApiProperty({
    enum: scheduleProblems,
    nullable: true,
    description:
      'Why the last attempt started no Run: the owner accepted no permission mode in the Chat (`no_mode`), or no model is usable (`no_model`).',
  })
  problem!: ScheduleProblem | null;
}

export class ChatSchedulesResponse {
  @ApiProperty({
    type: () => [ScheduleResponse],
    description: 'The schedules of the Chat, by number.',
  })
  items!: Array<ScheduleResponse>;
}

export class OwnedScheduleResponse extends ScheduleResponse {
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The title of the Chat, or null without one.',
  })
  chatTitle!: string | null;
}

export class OwnedSchedulesResponse {
  @ApiProperty({
    type: () => [OwnedScheduleResponse],
    description: 'Every schedule of the owner, the next time first.',
  })
  items!: Array<OwnedScheduleResponse>;
}
