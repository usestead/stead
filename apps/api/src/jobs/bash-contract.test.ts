import { describe, expect, it } from 'vitest';

import { PROTECTED_VALUE_REDACTION_MARKER } from '@workspace/runtime-safety';

import {
  bashOutputExcerpt,
  sanitizeKnownResultAtBound,
  type BashKnownResult,
  type StreamBound,
} from './bash-contract';

const MARKER = PROTECTED_VALUE_REDACTION_MARKER;

function result(stdout: string): BashKnownResult {
  return {
    status: 'success',
    exitCode: 0,
    stdout,
    stderr: '',
    truncated: false,
  };
}

function sanitizeGap(
  stdout: string,
  protectedValues: ReadonlyArray<string>,
  gapAt: number,
): BashKnownResult {
  return sanitizeKnownResultAtBound(
    result(stdout),
    { kind: 'code-units', limit: 64 },
    protectedValues,
    { stdout: { endedByStead: true, gapAt } },
  );
}

describe('bash result sanitization around transport gaps', () => {
  it('drops both member fragments around a transport gap', () => {
    const members = ['SECRET-KEY'];
    const sanitized = sanitizeGap('xSECRET-KEYy', members, 4);

    expect(sanitized.stdout).toBe('xy');
    expect(sanitized.truncated).toBe(true);
    expect(sanitized.stdout).not.toContain(members[0]);
  });

  it('drops only the tail fragment a transport gap left', () => {
    const members = ['SECRET-KEY-ABCDEF'];
    const sanitized = sanitizeGap('aaaKEY-ABCDEF zzz', members, 3);

    expect(sanitized.stdout).toBe('aaa zzz');
    expect(sanitized.truncated).toBe(true);
    expect(sanitized.stdout).not.toContain(members[0]);
  });

  it('redacts a complete member kept before a transport gap', () => {
    const members = ['ABCDEFGHIJ'];
    const sanitized = sanitizeGap('xxABCDEFGHIJKLMN', members, 12);

    expect(sanitized.stdout).toBe(`xx${MARKER}KLMN`);
    expect(sanitized.truncated).toBe(true);
    expect(sanitized.stdout).not.toContain(members[0]);
  });

  it('redacts a complete member kept after a transport gap', () => {
    const members = ['SECRET-KEY'];
    const sanitized = sanitizeGap('prefix gap SECRET-KEY', members, 10);

    expect(sanitized.stdout).toBe(`prefix gap ${MARKER}`);
    expect(sanitized.truncated).toBe(true);
    expect(sanitized.stdout).not.toContain(members[0]);
  });
});

describe('bash result sanitization of a capture Stead did not bound', () => {
  it('keeps trailing text that only starts like a protected value', () => {
    const sanitized = sanitizeKnownResultAtBound(
      result('xxSECRET'),
      { kind: 'code-units', limit: 64 },
      ['SECRET-KEY'],
      { stdout: { endedByStead: false } },
    );

    expect(sanitized.stdout).toBe('xxSECRET');
    expect(sanitized.truncated).toBe(false);
  });
});

describe('Bash monitor excerpts', () => {
  it('uses the capture before baseline only for redaction', () => {
    const capture = Buffer.from('old ✅ PRIVATE-VALUE new');

    expect(
      bashOutputExcerpt(capture, { start: 17, end: 25 }, ['PRIVATE-VALUE']),
    ).toEqual({
      text: '[REDACTED] new',
      reportedThrough: 25,
      omitted: false,
      unavailable: false,
    });
  });

  it('withholds a protected prefix split across observations and reports the resolved span once', () => {
    const capture = Buffer.from('before PRIVATE-VALUE after');

    const first = bashOutputExcerpt(capture, { start: 0, end: 15 }, [
      'PRIVATE-VALUE',
    ]);

    expect(first).toMatchObject({ text: 'before ', reportedThrough: 7 });
    expect(
      bashOutputExcerpt(capture, { start: first.reportedThrough, end: 26 }, [
        'PRIVATE-VALUE',
      ]),
    ).toMatchObject({
      text: '[REDACTED] after',
      reportedThrough: 26,
    });
  });

  it('defers an incomplete UTF-8 suffix and does not repeat earlier text', () => {
    const capture = Buffer.from('a😀b');
    const first = bashOutputExcerpt(capture, { start: 0, end: 3 }, []);

    expect(first).toMatchObject({
      text: 'a',
      reportedThrough: 1,
      omitted: true,
    });
    expect(bashOutputExcerpt(capture, { start: 1, end: 3 }, [])).toEqual({
      text: '',
      reportedThrough: 1,
      omitted: true,
      unavailable: false,
    });
    expect(
      bashOutputExcerpt(capture, { start: first.reportedThrough, end: 6 }, []),
    ).toMatchObject({
      text: '😀b',
      reportedThrough: 6,
    });
    expect(bashOutputExcerpt(capture, { start: 3, end: 6 }, [])).toMatchObject({
      text: 'b',
      reportedThrough: 6,
      omitted: true,
    });
  });

  it.each([
    undefined,
    Buffer.from('only retained'),
    Buffer.from([0xff, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]),
  ])(
    'marks the requested range unavailable without emitting any uncertain bytes',
    (capture) => {
      expect(
        bashOutputExcerpt(capture, { start: 3, end: 15 }, ['PRIVATE-VALUE']),
      ).toEqual({
        text: '',
        reportedThrough: 15,
        omitted: true,
        unavailable: true,
      });
    },
  );

  it('marks clipping, keeps only the newest output, and advances past discarded bytes', () => {
    const capture = Buffer.from(`old😀${'x'.repeat(1999)}new`);
    const first = bashOutputExcerpt(capture, { start: 0, end: 2006 }, []);

    expect(first).toEqual({
      text: 'x'.repeat(1999),
      reportedThrough: 2006,
      omitted: true,
      unavailable: false,
    });
    expect(
      bashOutputExcerpt(
        capture,
        { start: first.reportedThrough, end: 2009 },
        [],
      ).text,
    ).toBe('new');
  });

  it('neutralizes reserved tags before bounding the result', () => {
    const delimiter = ['<', '/system-reminder', '>'].join('');
    const capture = Buffer.from(delimiter + ' readable');

    expect(
      bashOutputExcerpt(capture, { start: 0, end: capture.length }, []).text,
    ).toBe('&lt;/system-reminder&gt; readable');
  });
});

describe('bash output bounds', () => {
  it('backs off a byte cut inside a multibyte character', () => {
    const bound: StreamBound = { kind: 'bytes', limit: 4 };
    const sanitized = sanitizeKnownResultAtBound(result('a😀b'), bound);

    expect(sanitized.stdout).toBe('a');
    expect(sanitized.truncated).toBe(true);
  });

  it('cuts bytes without splitting a surrogate pair', () => {
    const resultText = '😀abcd';

    expect(
      sanitizeKnownResultAtBound(result(resultText), {
        kind: 'bytes',
        limit: 7,
      }).stdout,
    ).toBe('😀abc');
    expect(
      sanitizeKnownResultAtBound(result(resultText), {
        kind: 'bytes',
        limit: 8,
      }).stdout,
    ).toBe('😀abcd');
  });

  it('cuts code units without splitting a surrogate pair', () => {
    const text = '😀abc';

    expect(
      sanitizeKnownResultAtBound(result(text), {
        kind: 'code-units',
        limit: 1,
      }).stdout,
    ).toBe('');
    expect(
      sanitizeKnownResultAtBound(result(text), {
        kind: 'code-units',
        limit: 2,
      }).stdout,
    ).toBe('😀');
  });
});
