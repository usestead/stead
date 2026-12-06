import { summarizeDevice } from './session-device';

describe('summarizeDevice', () => {
  it.each([
    {
      name: 'Safari on iPhone',
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1',
      expected: {
        browser: 'Safari',
        browserVersion: '18',
        os: 'iOS',
        osVersion: '18.2',
        deviceType: 'mobile',
      },
    },
    {
      name: 'Chrome on Windows',
      userAgent:
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      expected: {
        browser: 'Chrome',
        browserVersion: '131',
        os: 'Windows',
        osVersion: '10',
        deviceType: 'desktop',
      },
    },
    {
      name: 'Firefox on Linux',
      userAgent:
        'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0',
      expected: {
        browser: 'Firefox',
        browserVersion: '133',
        os: 'Linux',
        osVersion: null,
        deviceType: 'desktop',
      },
    },
    {
      name: 'an Android phone',
      userAgent:
        'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
      expected: {
        browser: 'Chrome',
        browserVersion: '131',
        os: 'Android',
        osVersion: '14',
        deviceType: 'mobile',
      },
    },
  ])('summarizes $name', ({ userAgent, expected }) => {
    expect(summarizeDevice(userAgent)).toEqual(expected);
  });

  it.each([
    null,
    '',
    '   ',
    'not a user agent',
    'curl/8.5.0',
    'x'.repeat(5000),
  ])('returns null for an empty or unknown value (%#)', (userAgent) => {
    expect(summarizeDevice(userAgent)).toBeNull();
  });
});
