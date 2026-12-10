import type {
  QuietHoursResponse,
  QuietHoursWindow,
  SetQuietHoursDto,
} from "../../api/generated/models";

export type { QuietHoursResponse, QuietHoursWindow };

/** The bounds `PUT /api/v1/me/quiet-hours` takes: both, never one. */
export type QuietHoursInput = SetQuietHoursDto;
