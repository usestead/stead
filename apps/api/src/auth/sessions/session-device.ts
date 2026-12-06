import Bowser from 'bowser';

export const DEVICE_TYPES = [
  'desktop',
  'mobile',
  'tablet',
  'tv',
  'bot',
] as const;

export type DeviceSummary = {
  browser: string | null;
  browserVersion: string | null;
  os: string | null;
  osVersion: string | null;
  deviceType: (typeof DEVICE_TYPES)[number] | null;
};

/** Null when the value names neither a browser nor an operating system. */
export function summarizeDevice(
  userAgent: string | null,
): DeviceSummary | null {
  if (!userAgent?.trim()) {
    return null;
  }

  const { browser, os, platform } = Bowser.parse(userAgent);

  if (!browser.name && !os.name) {
    return null;
  }

  const deviceType = DEVICE_TYPES.find((type) => type === platform.type);

  return {
    browser: browser.name ?? null,
    browserVersion: browser.version?.split('.')[0] || null,
    os: os.name ?? null,
    osVersion: os.versionName ?? os.version ?? null,
    deviceType: deviceType ?? null,
  };
}
