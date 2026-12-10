import { ApiProperty } from '@nestjs/swagger';
import { IsDivisibleBy, IsInt, Max, Min } from 'class-validator';

import { type QuietHours } from '../../db/schema';

/** Minutes in a day; each bound is below it. */
const MINUTES_PER_DAY = 1440;

/** Bounds are multiples of this many minutes. */
const QUIET_HOURS_STEP_MINUTES = 15;

const boundProperty = (description: string) =>
  ApiProperty({
    type: Number,
    minimum: 0,
    maximum: MINUTES_PER_DAY - 1,
    multipleOf: QUIET_HOURS_STEP_MINUTES,
    description,
  });

/**
 * PUT /api/v1/me/quiet-hours — replaces the caller's own window. Both bounds are
 * required: the pair is one atomic value with a cross-field rule, so a partial
 * update would validate against stored state. The schema cannot state that
 * rule (start differs from end), so the controller answers it with 422, like
 * the repositories name rule.
 *
 * There is no `userId` field, and there must never be one: the owner comes from
 * the authenticated session.
 */
export class SetQuietHoursDto {
  @boundProperty('Minutes since local midnight at which quiet hours begin.')
  @IsInt()
  @Min(0)
  @Max(MINUTES_PER_DAY - 1)
  @IsDivisibleBy(QUIET_HOURS_STEP_MINUTES)
  startMinute!: number;

  @boundProperty(
    'Minutes since local midnight at which quiet hours end, exclusive. An end before the start crosses midnight.',
  )
  @IsInt()
  @Min(0)
  @Max(MINUTES_PER_DAY - 1)
  @IsDivisibleBy(QUIET_HOURS_STEP_MINUTES)
  endMinute!: number;
}

export class QuietHoursWindow {
  @ApiProperty({ type: Number })
  startMinute!: number;

  @ApiProperty({ type: Number })
  endMinute!: number;
}

/** Egress allowlist: the two bounds, nothing else. */
export class QuietHoursResponse {
  @ApiProperty({ type: QuietHoursWindow, nullable: true })
  window!: QuietHoursWindow | null;
}

/** No row is a valid state meaning off, so a read never fails on first use. */
export function toQuietHoursResponse(
  row: QuietHours | undefined,
): QuietHoursResponse {
  return {
    window: row
      ? { startMinute: row.startMinute, endMinute: row.endMinute }
      : null,
  };
}
