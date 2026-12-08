import { afterAll, describe, expect, it } from "vitest";

import {
  dayCount,
  dayKey,
  groupChatsByDay,
  intensity,
  monthCount,
  monthWeeks,
  weekDays,
  yearMonths,
} from "./chat-calendar";

// The module buckets by the browser's local date, so pin a zone with DST.
// Set at load, before any describe body builds its fixtures.
const originalTimeZone = process.env.TZ;

process.env.TZ = "America/New_York";

afterAll(() => {
  if (originalTimeZone === undefined) delete process.env.TZ;
  else process.env.TZ = originalTimeZone;
});

const keys = (days: Array<Date>) => days.map(dayKey);

describe("weekDays", () => {
  it("starts on Monday and ends on Sunday", () => {
    // Wednesday 2026-11-25.
    expect(keys(weekDays(new Date(2026, 10, 25)))).toEqual([
      "2026-11-23",
      "2026-11-24",
      "2026-11-25",
      "2026-11-26",
      "2026-11-27",
      "2026-11-28",
      "2026-11-29",
    ]);
  });

  it("keeps a Sunday in the week that began the Monday before", () => {
    expect(dayKey(weekDays(new Date(2026, 10, 29))[0]!)).toBe("2026-11-23");
  });

  it("lists seven consecutive local dates across the fall DST change", () => {
    // 2026-11-01 is the 25-hour day in New York.
    expect(keys(weekDays(new Date(2026, 10, 1)))).toEqual([
      "2026-10-26",
      "2026-10-27",
      "2026-10-28",
      "2026-10-29",
      "2026-10-30",
      "2026-10-31",
      "2026-11-01",
    ]);
  });
});

describe("monthWeeks", () => {
  it("pads November 2026 with October and December days", () => {
    const weeks = monthWeeks(new Date(2026, 10, 15));

    expect(weeks).toHaveLength(6);
    expect(keys(weeks[0]!)[0]).toBe("2026-10-26");
    expect(keys(weeks[0]!)[6]).toBe("2026-11-01");
    expect(keys(weeks[5]!).at(-1)).toBe("2026-12-06");
  });

  it("needs no padding for a month that fills whole weeks", () => {
    // February 2027 starts on a Monday and ends on a Sunday.
    const weeks = monthWeeks(new Date(2027, 1, 10));

    expect(weeks).toHaveLength(4);
    expect(dayKey(weeks[0]![0]!)).toBe("2027-02-01");
    expect(dayKey(weeks[3]![6]!)).toBe("2027-02-28");
  });

  it("spans six weeks when a month starts late in the week", () => {
    // August 2026 starts on a Saturday.
    expect(monthWeeks(new Date(2026, 7, 1))).toHaveLength(6);
  });

  it("has no gap or repeat across the spring DST change", () => {
    const days = monthWeeks(new Date(2026, 2, 1)).flat();

    // 2026-03-08 is the 23-hour day in New York.
    expect(new Set(keys(days)).size).toBe(days.length);
    expect(days.every((day) => day.getHours() === 0)).toBe(true);
  });
});

describe("groupChatsByDay", () => {
  it("buckets by the local date of updatedAt, newest first", () => {
    // 03:30Z on the 24th is 22:30 on the 23rd in New York (UTC-5).
    const late = { id: "late", updatedAt: "2026-11-24T03:30:00.000Z" };
    const early = { id: "early", updatedAt: "2026-11-23T14:00:00.000Z" };
    const next = { id: "next", updatedAt: "2026-11-24T15:00:00.000Z" };

    const byDay = groupChatsByDay([early, next, late]);

    expect(byDay.get("2026-11-23")?.map((chat) => chat.id)).toEqual([
      "late",
      "early",
    ]);
    expect(byDay.get("2026-11-24")?.map((chat) => chat.id)).toEqual(["next"]);
  });

  it("buckets the instants around a DST change by their local date", () => {
    // 05:30Z on 2026-11-01 is 01:30 EDT; 06:30Z is 01:30 EST again.
    const chats = [
      { updatedAt: "2026-11-01T05:30:00.000Z" },
      { updatedAt: "2026-11-01T06:30:00.000Z" },
      { updatedAt: "2026-11-02T04:59:00.000Z" },
      { updatedAt: "2026-11-02T05:00:00.000Z" },
    ];

    const byDay = groupChatsByDay(chats);

    expect(byDay.get("2026-11-01")).toHaveLength(3);
    expect(byDay.get("2026-11-02")).toHaveLength(1);
  });
});

describe("counts", () => {
  const byDay = groupChatsByDay([
    { updatedAt: "2026-11-23T15:00:00.000Z" },
    { updatedAt: "2026-11-23T16:00:00.000Z" },
    { updatedAt: "2026-11-30T15:00:00.000Z" },
    { updatedAt: "2026-12-01T15:00:00.000Z" },
  ]);

  it("counts a day", () => {
    expect(dayCount(byDay, new Date(2026, 10, 23))).toBe(2);
    expect(dayCount(byDay, new Date(2026, 10, 24))).toBe(0);
  });

  it("counts a month without its neighbors", () => {
    expect(monthCount(byDay, new Date(2026, 10, 10))).toBe(3);
    expect(monthCount(byDay, new Date(2026, 11, 10))).toBe(1);
    expect(monthCount(byDay, new Date(2026, 9, 10))).toBe(0);
  });
});

describe("yearMonths", () => {
  it("lists the first day of each of the twelve months", () => {
    const months = yearMonths(new Date(2026, 5, 17));

    expect(months).toHaveLength(12);
    expect(keys(months)[0]).toBe("2026-01-01");
    expect(keys(months)[11]).toBe("2026-12-01");
  });
});

describe("intensity", () => {
  it.each([
    [0, 0],
    [1, 1],
    [2, 2],
    [3, 3],
    [4, 3],
    [5, 4],
    [40, 4],
  ])("maps %i chats to level %i", (count, level) => {
    expect(intensity(count)).toBe(level);
  });
});
