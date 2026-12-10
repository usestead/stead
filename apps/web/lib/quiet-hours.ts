/*
 * Quiet-hours window arithmetic. A window is two minutes-since-midnight
 * bounds read on the device's own clock: it carries no time zone, so a
 * clock change keeps the wall-clock bounds. The end is exclusive, and an end
 * before the start crosses midnight.
 */

export type QuietHoursBounds = { startMinute: number; endMinute: number };

export const MINUTES_PER_DAY = 1440;

/** The step both bounds sit on, which the API enforces. */
export const QUIET_HOURS_STEP = 15;

/** The window a first switch-on sets: 23:00 to 07:00. */
export const DEFAULT_QUIET_HOURS: QuietHoursBounds = {
  startMinute: 23 * 60,
  endMinute: 7 * 60,
};

/** Whether a local time falls inside the window. */
export function isInsideQuietHours(
  window: QuietHoursBounds,
  now: Date,
): boolean {
  const minute = now.getHours() * 60 + now.getMinutes();
  const { startMinute: start, endMinute: end } = window;

  return start < end
    ? minute >= start && minute < end
    : minute >= start || minute < end;
}

/** Every bound the pickers offer, in order. */
export const QUIET_HOURS_MINUTES: ReadonlyArray<number> = Array.from(
  { length: MINUTES_PER_DAY / QUIET_HOURS_STEP },
  (_, index) => index * QUIET_HOURS_STEP,
);

/** A bound as a time of day in the device's locale format. */
export function formatMinute(minute: number): string {
  return new Date(2000, 0, 1, 0, minute).toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
}

/** How long a window lasts, as "7 h 30 min", dropping a zero part. */
export function describeDuration(window: QuietHoursBounds): string {
  const total =
    (window.endMinute - window.startMinute + MINUTES_PER_DAY) % MINUTES_PER_DAY;

  const hours = Math.floor(total / 60);
  const minutes = total % 60;

  return [hours > 0 ? `${hours} h` : "", minutes > 0 ? `${minutes} min` : ""]
    .filter(Boolean)
    .join(" ");
}
