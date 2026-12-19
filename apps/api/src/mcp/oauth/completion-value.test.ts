import { describe, expect, it } from 'vitest';

import { decodeCompletionValue } from './completion-value';
import { McpOAuthError } from './oauth-failure';

const encode = (text: string) => Buffer.from(text).toString('base64url');

function reasonOf(run: () => void): string | undefined {
  try {
    run();
  } catch (error) {
    return error instanceof McpOAuthError ? error.reason : 'other';
  }

  return undefined;
}

describe('decodeCompletionValue', () => {
  it('reads the value exactly as the callback page encodes it', () => {
    // The literal the web page's encoder test pins for these three fields.
    const value = encode('{"code":"c","state":"s","iss":"https://a.example"}');

    expect(decodeCompletionValue(` ${value}\n`)).toEqual({
      code: 'c',
      state: 's',
      iss: 'https://a.example',
    });
  });

  it('reads the issuer segment of the callback path', () => {
    const segment = 'ZE2J8ayaFIfCkeB3Lk-qemb1r9-rp1zMy8gyNIm2Xq0';

    expect(
      decodeCompletionValue(
        encode(`{"code":"c","state":"s","segment":"${segment}"}`),
      ),
    ).toEqual({ code: 'c', state: 's', segment });
  });

  it.each(['', 'short', 'ZE2J8ayaFIfCkeB3Lk-qemb1r9-rp1zMy8gyNIm2Xq0/x'])(
    'refuses a segment that is not one issuer segment: %j',
    (segment) => {
      expect(
        reasonOf(() =>
          decodeCompletionValue(
            encode(`{"code":"c","state":"s","segment":"${segment}"}`),
          ),
        ),
      ).toBe('callback_invalid');
    },
  );

  it('reads a value without iss', () => {
    expect(decodeCompletionValue(encode('{"code":"c","state":"s"}'))).toEqual({
      code: 'c',
      state: 's',
    });
  });

  it('reads a unicode value', () => {
    expect(
      decodeCompletionValue(encode('{"code":"cöd€","state":"s"}')).code,
    ).toBe('cöd€');
  });

  it.each([
    ['not base64url', 'a b!c', 'callback_invalid'],
    ['padding', `${encode('{"code":"c","state":"s"}')}=`, 'callback_invalid'],
    ['not JSON', encode('nope'), 'callback_invalid'],
    ['a missing state', encode('{"code":"c"}'), 'callback_invalid'],
    ['an empty code', encode('{"code":"","state":"s"}'), 'callback_invalid'],
    [
      'an extra key',
      encode('{"code":"c","state":"s","x":"y"}'),
      'callback_invalid',
    ],
    [
      'a repeated iss',
      encode('{"code":"c","state":"s","iss":"a","iss":"a"}'),
      'duplicate_iss',
    ],
    [
      'a value over 8 KiB',
      encode(`{"code":"${'c'.repeat(8200)}","state":"s"}`),
      'callback_too_large',
    ],
  ])('refuses %s', (_name, value, reason) => {
    expect(reasonOf(() => decodeCompletionValue(value))).toBe(reason);
  });

  it('accepts a value of exactly 8 KiB', () => {
    const filler = 'c'.repeat(8192 - '{"code":"","state":"s"}'.length);

    expect(
      decodeCompletionValue(encode(`{"code":"${filler}","state":"s"}`)).code,
    ).toBe(filler);
  });

  it('does not count an iss inside a string', () => {
    expect(
      decodeCompletionValue(
        encode(String.raw`{"code":"a \"iss\": b","state":"s","iss":"i"}`),
      ).iss,
    ).toBe('i');
  });

  it('carries no text of the value in its failure', () => {
    try {
      decodeCompletionValue(encode('{"code":"SECRET-CODE"}'));
    } catch (error) {
      expect(String(error)).not.toContain('SECRET');
    }
  });
});
