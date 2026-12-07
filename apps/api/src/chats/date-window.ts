import { NativeFileError } from '@workspace/native-file-tools';
import { resolveInstanceTimezone } from '../prompts/temporal-anchor';

export type ChatDateWindow = {
  after?: Date;
  before?: Date;
};

const DATE_FORMS =
  'D<date>..<date>, D<date>.., D..<date>, D<date>, D<yyyy-mm>, or D<yyyy>.';

const DATE = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/u;

const DATE_MEMBER =
  /^D((?:\d{4}(?:-\d{2}(?:-\d{2})?)?(?:\.\.(?:\d{4}(?:-\d{2}(?:-\d{2})?)?)?)?)|(?:\.\.\d{4}(?:-\d{2}(?:-\d{2})?)?))$/u;

const DATE_FORMATTERS = new Map<string, Intl.DateTimeFormat>();

/** Parse the leading D member; return null when the selector has no date unit. */
export function parseChatDateWindow(
  selector: string,
  timeZone = resolveInstanceTimezone(),
): ChatDateWindow | null {
  const member = selector.split(',')[0];

  if (!member.startsWith('D')) return null;

  const match = DATE_MEMBER.exec(member);

  if (!match) throw invalidWindow();
  const body = match[1] ?? '';
  const separator = body.indexOf('..');
  let first: string | undefined;
  let last: string | undefined;

  if (separator < 0) {
    first = body;
    last = body;
  } else {
    first = body.slice(0, separator) || undefined;
    last = body.slice(separator + 2) || undefined;
  }

  const firstDate = first ? parseDate(first) : undefined;
  const lastDate = last ? parseDate(last) : undefined;

  if (
    (first && !firstDate) ||
    (last && !lastDate) ||
    (firstDate && lastDate && firstDate.key > lastDate.endKey)
  )
    throw invalidWindow();

  if (!firstDate && !lastDate) throw invalidWindow();

  return {
    after: firstDate
      ? localMidnight(firstDate.year, firstDate.month, firstDate.day, timeZone)
      : undefined,
    before: lastDate
      ? localMidnight(
          ...nextDate(lastDate.year, lastDate.endMonth, lastDate.endDay),
          timeZone,
        )
      : undefined,
  };
}

function parseDate(value: string):
  | {
      year: number;
      month: number;
      day: number;
      endMonth: number;
      endDay: number;
      key: string;
      endKey: string;
    }
  | undefined {
  const match = DATE.exec(value);

  if (!match) return undefined;
  const year = Number(match[1]);
  const hasMonth = match[2] !== undefined;
  const month = Number(match[2] ?? 1);
  const day = Number(match[3] ?? 1);

  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month))
    return undefined;

  const endMonth = hasMonth ? month : 12;
  const endDay = match[3] ? day : daysInMonth(year, endMonth);

  return {
    year,
    month,
    day,
    endMonth,
    endDay,
    key: `${match[1]}-${match[2] ?? '01'}-${match[3] ?? '01'}`,
    endKey: `${match[1]}-${String(endMonth).padStart(2, '0')}-${String(endDay).padStart(2, '0')}`,
  };
}

function daysInMonth(year: number, month: number): number {
  const end = new Date(0);
  end.setUTCFullYear(year, month, 0);

  return end.getUTCDate();
}

function nextDate(
  year: number,
  month: number,
  day: number,
): [number, number, number] {
  const next = new Date(0);
  next.setUTCFullYear(year, month - 1, day + 1);

  return [next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate()];
}

function localMidnight(
  year: number,
  month: number,
  day: number,
  timeZone: string,
): Date {
  const wall = new Date(0);
  wall.setUTCFullYear(year, month - 1, day);
  const wallTime = wall.getTime();
  let instant = wallTime;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const offset = zoneOffset(instant, timeZone);
    const adjusted = wallTime - offset;

    if (adjusted === instant) break;
    instant = adjusted;
  }

  return new Date(instant);
}

function zoneOffset(instant: number, timeZone: string): number {
  let formatter = DATE_FORMATTERS.get(timeZone);

  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    DATE_FORMATTERS.set(timeZone, formatter);
  }

  const parts = formatter.formatToParts(new Date(instant));

  const values = Object.fromEntries(
    parts.map(({ type, value }) => [type, value]),
  );

  const wall = new Date(0);
  wall.setUTCFullYear(
    Number(values.year),
    Number(values.month) - 1,
    Number(values.day),
  );
  wall.setUTCHours(
    Number(values.hour),
    Number(values.minute),
    Number(values.second),
  );
  const wallTime = wall.getTime();

  return wallTime - Math.floor(instant / 1000) * 1000;
}

function invalidWindow(): NativeFileError {
  return new NativeFileError(
    'invalid_selector',
    `The Chat date selector is invalid. Accepted forms are ${DATE_FORMS}`,
  );
}
