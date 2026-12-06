import { describe, expect, it } from "vitest";

import { relativeLabel, resolveZones } from "./timestamp.js";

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
