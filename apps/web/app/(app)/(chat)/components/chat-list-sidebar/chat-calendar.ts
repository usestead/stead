import {
  addDays,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  startOfMonth,
  startOfWeek,
} from "date-fns";

/** Weeks run Monday to Sunday. */
const WEEK = { weekStartsOn: 1 } as const;

/** The local calendar date a Chat belongs to, as `yyyy-MM-dd`. */
export function dayKey(date: Date): string {
  return format(date, "yyyy-MM-dd");
}

/** Chats by the local date of their `updatedAt`, newest first within a day. */
export function groupChatsByDay<T extends { updatedAt: string }>(
  chats: ReadonlyArray<T>,
): Map<string, Array<T>> {
  const byDay = new Map<string, Array<T>>();

  const newestFirst = [...chats].sort(
    (a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt),
  );

  for (const chat of newestFirst) {
    const key = dayKey(new Date(chat.updatedAt));
    const day = byDay.get(key);

    if (day) day.push(chat);
    else byDay.set(key, [chat]);
  }

  return byDay;
}

/** The seven days of the week containing `anchor`, Monday first. */
export function weekDays(anchor: Date): Array<Date> {
  const start = startOfWeek(anchor, WEEK);

  return Array.from({ length: 7 }, (_, index) => addDays(start, index));
}

/** The month containing `anchor` as whole Monday-first weeks, including the
 *  leading and trailing days of the neighboring months. */
export function monthWeeks(anchor: Date): Array<Array<Date>> {
  const days = eachDayOfInterval({
    start: startOfWeek(startOfMonth(anchor), WEEK),
    end: endOfWeek(endOfMonth(anchor), WEEK),
  });

  return Array.from({ length: days.length / 7 }, (_, week) =>
    days.slice(week * 7, week * 7 + 7),
  );
}

/** The first day of each month of `anchor`'s year. */
export function yearMonths(anchor: Date): Array<Date> {
  return Array.from(
    { length: 12 },
    (_, month) => new Date(anchor.getFullYear(), month, 1),
  );
}

/** How many Chats a day holds. */
export function dayCount(
  byDay: ReadonlyMap<string, ReadonlyArray<unknown>>,
  day: Date,
): number {
  return byDay.get(dayKey(day))?.length ?? 0;
}

/** How many Chats the month containing `month` holds. */
export function monthCount(
  byDay: ReadonlyMap<string, ReadonlyArray<unknown>>,
  month: Date,
): number {
  return eachDayOfInterval({
    start: startOfMonth(month),
    end: endOfMonth(month),
  }).reduce((total, day) => total + dayCount(byDay, day), 0);
}

export type Intensity = 0 | 1 | 2 | 3 | 4;

/** A day's heatmap level: 0 for none, then 1, 2, 3-4, and 5 or more. */
export function intensity(count: number): Intensity {
  if (count <= 0) return 0;

  if (count <= 2) return count === 1 ? 1 : 2;

  return count <= 4 ? 3 : 4;
}
