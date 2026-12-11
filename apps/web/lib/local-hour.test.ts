import { describe, expect, it } from "vitest";

import {
  dayNumberIn,
  hourKeyInTimeZone,
  hourKeyOf,
  isKnownTimeZone,
} from "./local-hour";

describe("hourKeyOf", () => {
  it("joins the local year, zero-based month, day and hour", () => {
    expect(hourKeyOf(new Date(2026, 11, 11, 9, 59))).toBe("2026-11-11-9");
  });
});

describe("hourKeyInTimeZone", () => {
  const instant = new Date("2026-12-31T23:30:00Z");

  it.each([
    ["UTC", "2026-11-31-23"],
    // Across midnight and the year: the key is the zone's wall clock.
    ["Asia/Tokyo", "2027-0-1-8"],
    ["America/Los_Angeles", "2026-11-31-15"],
    // A half-hour offset still lands in one hour.
    ["Asia/Kolkata", "2027-0-1-5"],
  ])("reads the wall clock of %s", (timeZone, expected) => {
    expect(hourKeyInTimeZone(instant, timeZone)).toBe(expected);
  });

  it("writes midnight as hour 0, like Date", () => {
    expect(hourKeyInTimeZone(new Date("2026-06-01T00:10:00Z"), "UTC")).toBe(
      "2026-5-1-0",
    );
  });

  it("agrees with hourKeyOf for the process's own zone", () => {
    const { timeZone } = Intl.DateTimeFormat().resolvedOptions();

    expect(hourKeyInTimeZone(instant, timeZone)).toBe(hourKeyOf(instant));
  });

  it.each(["", "Not/AZone", "<script>"])(
    "returns null for the unknown zone %j",
    (timeZone) => {
      expect(hourKeyInTimeZone(instant, timeZone)).toBeNull();
    },
  );
});

describe("isKnownTimeZone", () => {
  it.each(["UTC", "Europe/Madrid", "Asia/Tokyo"])("knows %s", (timeZone) => {
    expect(isKnownTimeZone(timeZone)).toBe(true);
  });

  it.each(["", "Not/AZone", "<script>"])("rejects %j", (timeZone) => {
    expect(isKnownTimeZone(timeZone)).toBe(false);
  });
});

describe("dayNumberIn", () => {
  // 23:30 UTC on the 10th: already the 11th in Tokyo, still the 10th in LA.
  const late = new Date("2026-12-10T23:30:00Z");
  const nextMorning = new Date("2026-12-11T08:00:00Z");

  it("counts one day apart across the zone's own midnight", () => {
    expect(dayNumberIn(nextMorning, "UTC") - dayNumberIn(late, "UTC")).toBe(1);
  });

  it("puts two moments on one day where the zone's day holds both", () => {
    expect(dayNumberIn(late, "Asia/Tokyo")).toBe(
      dayNumberIn(nextMorning, "Asia/Tokyo"),
    );
  });

  it("differs between zones for the same moment", () => {
    expect(
      dayNumberIn(late, "Asia/Tokyo") -
        dayNumberIn(late, "America/Los_Angeles"),
    ).toBe(1);
  });

  it("counts an unknown zone in UTC", () => {
    expect(dayNumberIn(late, "Not/AZone")).toBe(dayNumberIn(late, "UTC"));
  });
});
