import type { DeviceSummaryResponse } from "@/lib/api/generated/models";

const FORM_FACTORS = {
  mobile: "Phone",
  tablet: "Tablet",
  tv: "TV",
  bot: "Bot",
} as const;

/** One line for the API's device summary: "Chrome 131 on Windows". A phone,
 *  tablet or TV also gets its operating system version and form factor
 *  ("Safari on iOS 18.2 · Phone"), because a desktop User-Agent freezes the
 *  version of its operating system. A `null` summary is an unknown device. */
export function deviceLabel(summary: DeviceSummaryResponse | null): string {
  if (summary === null) return "Unknown device";

  const browser = [summary.browser ?? "Unknown browser", summary.browserVersion]
    .filter(Boolean)
    .join(" ");

  const formFactor =
    summary.deviceType && summary.deviceType !== "desktop"
      ? FORM_FACTORS[summary.deviceType]
      : null;

  const system = [summary.os, formFactor ? summary.osVersion : null]
    .filter(Boolean)
    .join(" ");

  const label = system ? `${browser} on ${system}` : browser;

  return formFactor ? `${label} · ${formFactor}` : label;
}
