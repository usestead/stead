import { describe, expect, it } from "vitest";

import {
  naturalLabel,
  preciseRelativeLabel,
  relativeLabel,
  resolveZones,
} from "./timestamp.js";

const zoneNames = (zones: ReturnType<typeof resolveZones>) =>
  zones.map(({ zone }) => zone);

describe("resolveZones", () => {
  it("resolves ~local, collapses aliases and duplicates, keeps first-seen order", () => {
    expect(zoneNames(resolveZones(["UTC", "~local"], "UTC"))).toEqual(["UTC"]);
    expect(
      zoneNames(resolveZones(["Etc/UTC", "UTC", "~local"], "UTC")),
    ).toEqual(["UTC"]);
    expect(zoneNames(resolveZones(["~local", "UTC"], "Europe/Madrid"))).toEqual(
      ["Europe/Madrid", "UTC"],
    );
  });

  it("marks the local zone, also when ~local collapses into an explicit zone", () => {
    expect(resolveZones(["UTC", "~local"], "Europe/Madrid")).toEqual([
      { zone: "UTC", local: false },
      { zone: "Europe/Madrid", local: true },
    ]);
    expect(
      resolveZones(["Europe/Madrid", "UTC", "~local"], "Europe/Madrid"),
    ).toEqual([
      { zone: "Europe/Madrid", local: true },
      { zone: "UTC", local: false },
    ]);
  });

  it("drops a name the runtime does not know", () => {
    expect(zoneNames(resolveZones(["Mars/Olympus", "UTC"], "UTC"))).toEqual([
      "UTC",
    ]);
  });
});

describe("relativeLabel", () => {
  const now = Date.UTC(2026, 9, 11, 12, 0, 0);

  it("picks the largest unit that fits, past and future", () => {
    expect(relativeLabel(now - 4 * 60_000, now)).toBe("4 minutes ago");
    expect(relativeLabel(now + 2 * 86_400_000, now)).toBe("in 2 days");
    expect(relativeLabel(now - 30_000, now)).toBe("30 seconds ago");
  });
});

describe("naturalLabel", () => {
  const now = Date.UTC(2026, 9, 11, 12, 0, 0);
  const label = (at: number) => naturalLabel(at, now, "UTC", "en-GB");

  it("reads minutes inside the hour, and just now inside the minute", () => {
    expect(label(now - 30_000)).toBe("just now");
    expect(label(now - 12 * 60_000)).toBe("12 min ago");
    expect(label(now + 5 * 60_000)).toBe("in 5 min");
  });

  it("reads Today, Yesterday and Tomorrow with the clock time", () => {
    expect(label(Date.UTC(2026, 9, 11, 9, 12))).toBe("Today, 09:12");
    expect(label(Date.UTC(2026, 9, 10, 23, 59))).toBe("Yesterday, 23:59");
    expect(label(Date.UTC(2026, 9, 12, 8, 0))).toBe("Tomorrow, 08:00");
  });

  it("reads the date this year, and the year for an older one", () => {
    expect(label(Date.UTC(2026, 0, 3, 14, 0))).toBe("3 Jan, 14:00");
    expect(label(Date.UTC(2025, 9, 11, 14, 0))).toBe("11 Oct 2025");
  });

  it("drops the leading zero of the hour on a 12-hour clock", () => {
    expect(
      naturalLabel(Date.UTC(2026, 9, 11, 9, 12), now, "UTC", "en-US"),
    ).toBe("Today, 9:12 AM");
  });

  it("decides the day in the given zone, not UTC", () => {
    // 23:30 UTC on the 10th is already the 11th in Madrid (UTC+2).
    expect(
      naturalLabel(
        Date.UTC(2026, 9, 10, 23, 30),
        now,
        "Europe/Madrid",
        "en-GB",
      ),
    ).toBe("Today, 01:30");
  });
});

describe("preciseRelativeLabel", () => {
  const now = Date.UTC(2026, 9, 11, 12, 0, 0);
  const ago = (ms: number) => preciseRelativeLabel(now - ms, now);

  it("gives the largest unit and the two after it, without zeros", () => {
    expect(ago(((3 * 24 + 4) * 60 + 57) * 60_000)).toBe(
      "3 days, 4 hours, 57 minutes ago",
    );
    expect(ago((3 * 24 * 60 + 5) * 60_000)).toBe("3 days, 5 minutes ago");
    expect(ago(125_000)).toBe("2 minutes, 5 seconds ago");
    expect(ago(1000)).toBe("1 second ago");
  });

  it("reads the future and the present", () => {
    expect(preciseRelativeLabel(now + 3_600_000, now)).toBe("in 1 hour");
    expect(preciseRelativeLabel(now, now)).toBe("just now");
  });
});
