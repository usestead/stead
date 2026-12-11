/** The cookie the browser keeps its IANA time zone in, so the server can
 *  render what depends on the owner's local hour (the new-chat greeting). */
export const TIME_ZONE_COOKIE = "time_zone";

/**
 * A local date and hour as `y-m-d-h` (month from 0, like `Date`): a string,
 * so two reads within the hour are equal.
 */
export function hourKeyOf(now: Date): string {
  return [
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    now.getHours(),
  ].join("-");
}

type WallClock = { year: number; month: number; day: number; hour: number };

/** The wall clock of `timeZone` at `now` (month from 0); null when the zone
 *  is not one this runtime knows (the cookie is the browser's to write). */
function wallClockIn(now: Date, timeZone: string): WallClock | null {
  let parts: Array<Intl.DateTimeFormatPart>;

  try {
    parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      hourCycle: "h23",
    }).formatToParts(now);
  } catch {
    return null;
  }

  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((candidate) => candidate.type === type)?.value);

  return {
    year: part("year"),
    month: part("month") - 1,
    day: part("day"),
    hour: part("hour"),
  };
}

/** `hourKeyOf` for the wall clock of `timeZone`; null for an unknown zone. */
export function hourKeyInTimeZone(now: Date, timeZone: string): string | null {
  const clock = wallClockIn(now, timeZone);

  return clock === null
    ? null
    : [clock.year, clock.month, clock.day, clock.hour].join("-");
}

/**
 * The day number (see `dayNumberIn`) of the same date one month before `now`
 * in `timeZone`, clamped to the shorter month's last day, as date-fns'
 * `subMonths` does. An unknown zone counts in UTC.
 */
export function monthAgoDayIn(now: Date, timeZone: string): number {
  const clock = wallClockIn(now, timeZone) ?? {
    year: now.getUTCFullYear(),
    month: now.getUTCMonth(),
    day: now.getUTCDate(),
  };

  const lastDayOfPreviousMonth = new Date(
    Date.UTC(clock.year, clock.month, 0),
  ).getUTCDate();

  return (
    Date.UTC(
      clock.year,
      clock.month - 1,
      Math.min(clock.day, lastDayOfPreviousMonth),
    ) / 86_400_000
  );
}

/** Whether this runtime knows `timeZone` as an IANA zone. */
export function isKnownTimeZone(timeZone: string): boolean {
  return wallClockIn(new Date(0), timeZone) !== null;
}

/**
 * The calendar day `at` falls on in `timeZone`, as a count of days: two
 * moments share a day when their numbers are equal, and yesterday is one
 * less. An unknown zone counts in UTC.
 */
export function dayNumberIn(at: Date, timeZone: string): number {
  const clock = wallClockIn(at, timeZone) ?? {
    year: at.getUTCFullYear(),
    month: at.getUTCMonth(),
    day: at.getUTCDate(),
  };

  return Date.UTC(clock.year, clock.month, clock.day) / 86_400_000;
}
