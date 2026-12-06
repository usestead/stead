import { describe, expect, it } from "vitest";

import type { DeviceSummaryResponse } from "@/lib/api/generated/models";

import { deviceLabel } from "./device-label";

const summary = (
  overrides: Partial<DeviceSummaryResponse>,
): DeviceSummaryResponse => ({
  browser: null,
  browserVersion: null,
  os: null,
  osVersion: null,
  deviceType: null,
  ...overrides,
});

describe("deviceLabel", () => {
  it("names a desktop browser and system without the system version", () => {
    expect(
      deviceLabel(
        summary({
          browser: "Chrome",
          browserVersion: "131",
          os: "Windows",
          osVersion: "10",
          deviceType: "desktop",
        }),
      ),
    ).toBe("Chrome 131 on Windows");
  });

  it("adds the system version and form factor for a phone", () => {
    expect(
      deviceLabel(
        summary({
          browser: "Safari",
          os: "iOS",
          osVersion: "18.2",
          deviceType: "mobile",
        }),
      ),
    ).toBe("Safari on iOS 18.2 · Phone");
  });

  it("labels a tablet and tolerates an unidentified system or browser", () => {
    expect(
      deviceLabel(
        summary({
          browser: "Chrome",
          os: "Android",
          osVersion: "14",
          deviceType: "tablet",
        }),
      ),
    ).toBe("Chrome on Android 14 · Tablet");
    expect(deviceLabel(summary({ os: "Linux" }))).toBe(
      "Unknown browser on Linux",
    );
    expect(
      deviceLabel(summary({ browser: "Firefox", browserVersion: "133" })),
    ).toBe("Firefox 133");
  });

  it("calls a null summary an unknown device", () => {
    expect(deviceLabel(null)).toBe("Unknown device");
  });
});
