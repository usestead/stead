import { CronExpressionParser } from 'cron-parser';

import {
  formatTemporalAnchor,
  isIanaTimeZone,
} from '../../prompts/temporal-anchor';

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const MAX_AHEAD_MS = 366 * DAY_MS;

/** The smallest time between two fires of one expression. */
const MIN_GAP_MINUTES = 15;

/** The temporal anchor shows the model a space where ISO 8601 has a `T`. */
const LOCAL_TIME = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})$/u;

/** The parser also takes `@daily`, `L`, `#`, `H`, and other field counts. */
const CRON_VALUE = String.raw`(?:\*|(?:\d+|[a-z]{3})(?:-(?:\d+|[a-z]{3}))?)(?:/\d+)?`;
const CRON_FIELD = `${CRON_VALUE}(?:,${CRON_VALUE})*`;
const CRON_FORM = new RegExp(`^${CRON_FIELD}(?: ${CRON_FIELD}){4}$`, 'iu');

export type TimeRule =
  | { readonly at: string; readonly cron: null }
  | { readonly at: null; readonly cron: string };

export type TimeRefusal = 'invalid_time' | 'invalid_time_zone' | 'too_frequent';

type TimeInput = {
  readonly at?: string | undefined;
  readonly cron?: string | undefined;
  readonly timeZone: string;
};

/** Checks a time rule and finds its first time (scheduled-runs design D5). */
export function resolveTimeRule(
  { at, cron, timeZone }: TimeInput,
  now: Date,
):
  | { rule: TimeRule; timeZone: string; nextAt: Date }
  | { refusal: TimeRefusal } {
  const zone = canonicalZone(timeZone);

  if (zone === undefined) return { refusal: 'invalid_time_zone' };

  if (at !== undefined && cron === undefined) {
    const nextAt = instantOf(at, zone);

    return nextAt !== undefined &&
      nextAt > now &&
      nextAt.getTime() - now.getTime() <= MAX_AHEAD_MS
      ? {
          rule: { at: at.replace(' ', 'T'), cron: null },
          timeZone: zone,
          nextAt,
        }
      : { refusal: 'invalid_time' };
  }

  if (cron === undefined || at !== undefined)
    return { refusal: 'invalid_time' };

  const expression = cron.trim().replaceAll(/\s+/gu, ' ');
  const nextAt = nextCronTime(expression, zone, now, now);

  if (nextAt === undefined) return { refusal: 'invalid_time' };

  return hasCloseMinutes(expression)
    ? { refusal: 'too_frequent' }
    : { rule: { at: null, cron: expression }, timeZone: zone, nextAt };
}

/**
 * The first time of an expression that is after `now`, counted from the
 * planned time. A count from now would give a schedule that waited the second
 * of two equal local times. Undefined when the expression has none.
 */
export function nextCronTime(
  expression: string,
  timeZone: string,
  planned: Date,
  now: Date,
): Date | undefined {
  if (!CRON_FORM.test(expression)) return undefined;

  // Only a clock change makes the start matter, so two days are enough.
  const start = Math.max(planned.getTime(), now.getTime() - 2 * DAY_MS);

  try {
    const times = CronExpressionParser.parse(expression, {
      tz: timeZone,
      currentDate: new Date(start),
    });

    let next = times.next().toDate();

    while (next <= now) next = times.next().toDate();

    return next;
  } catch {
    return undefined;
  }
}

/** The instant of a local time: the first of two, and none that is skipped. */
function instantOf(local: string, timeZone: string): Date | undefined {
  const match = LOCAL_TIME.exec(local);

  if (!match) return undefined;

  const [year, month, day, hour, minute] = match.slice(1).map(Number);
  const wall = Date.UTC(year, month - 1, day, hour, minute);

  // An offset is at most 14 hours, so this start is before the local day.
  const instant = nextCronTime(
    `${minute} ${hour} ${day} ${month} *`,
    timeZone,
    new Date(wall - DAY_MS),
    new Date(wall - DAY_MS),
  );

  return instant !== undefined &&
    formatTemporalAnchor(instant, timeZone).systemTime.startsWith(
      local.replace('T', ' '),
    )
    ? instant
    : undefined;
}

/** Whether two minutes of the expression are too close, across the hour too. */
function hasCloseMinutes(expression: string): boolean {
  const minutes = CronExpressionParser.parse(expression).fields.minute.values;

  return (
    minutes.length > 1 &&
    minutes.some(
      (minute, index) =>
        ((minutes[(index + 1) % minutes.length] ?? 0) - minute + 60) % 60 <
        MIN_GAP_MINUTES,
    )
  );
}

/**
 * One case for a zone, because `europe/madrid` names the same one. An alias
 * such as `Asia/Kolkata` keeps its name: Node resolves it to an older one.
 */
function canonicalZone(timeZone: string): string | undefined {
  if (!isIanaTimeZone(timeZone)) return undefined;

  try {
    const resolved = new Intl.DateTimeFormat('en-US', {
      timeZone,
    }).resolvedOptions().timeZone;

    return resolved.toLowerCase() === timeZone.toLowerCase()
      ? resolved
      : timeZone;
  } catch {
    return undefined;
  }
}
