import { describe, expect, it } from "vitest";

import {
  describeDuration,
  isInsideQuietHours,
  QUIET_HOURS_MINUTES,
} from "./quiet-hours";

/** A local time on an arbitrary day. */
const at = (hour: number, minute = 0) => new Date(2026, 10, 24, hour, minute);

const night = { startMinute: 23 * 60, endMinute: 7 * 60 };
const day = { startMinute: 9 * 60, endMinute: 17 * 60 };

describe("isInsideQuietHours", () => {
  it.each([
    [at(9, 0), true],
    [at(8, 59), false],
    [at(12, 0), true],
    [at(16, 59), true],
    [at(17, 0), false],
    [at(23, 30), false],
  ])("a same-day window reads %s as %s", (now, expected) => {
    expect(isInsideQuietHours(day, now)).toBe(expected);
  });

  it.each([
    [at(22, 59), false],
    [at(23, 0), true],
    [at(23, 30), true],
    [at(0, 0), true],
    [at(2, 0), true],
    [at(6, 59), true],
    [at(7, 0), false],
    [at(12, 0), false],
  ])("a crossing window reads %s as %s", (now, expected) => {
    expect(isInsideQuietHours(night, now)).toBe(expected);
  });

  it("reads a window ending at midnight as ending at 24:00", () => {
    const evening = { startMinute: 20 * 60, endMinute: 0 };

    expect(isInsideQuietHours(evening, at(23, 59))).toBe(true);
    expect(isInsideQuietHours(evening, at(0, 0))).toBe(false);
  });
});

describe("describeDuration", () => {
  it("writes hours and minutes", () => {
    expect(
      describeDuration({ startMinute: 23 * 60, endMinute: 6 * 60 + 30 }),
    ).toBe("7 h 30 min");
  });

  it("drops a zero part", () => {
    expect(describeDuration(night)).toBe("8 h");
    expect(describeDuration({ startMinute: 0, endMinute: 45 })).toBe("45 min");
  });
});

describe("QUIET_HOURS_MINUTES", () => {
  it("lists the 96 quarter-hour bounds of a day", () => {
    expect(QUIET_HOURS_MINUTES).toHaveLength(96);
    expect(QUIET_HOURS_MINUTES[0]).toBe(0);
    expect(QUIET_HOURS_MINUTES.at(-1)).toBe(1425);
  });
});
