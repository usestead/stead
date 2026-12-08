import { describe, expect, it } from 'vitest';
import { NativeFileError } from '@workspace/native-file-tools';
import { parseChatDateWindow } from './date-window';

describe('parseChatDateWindow', () => {
  it('converts whole dates in the requested timezone to a half-open instant range', () => {
    expect(parseChatDateWindow('D2026-09', 'UTC')).toEqual({
      after: new Date('2026-09-01T00:00:00.000Z'),
      before: new Date('2026-10-01T00:00:00.000Z'),
    });
    expect(parseChatDateWindow('D2026-09-01..2026-09-02', 'UTC')).toEqual({
      after: new Date('2026-09-01T00:00:00.000Z'),
      before: new Date('2026-09-03T00:00:00.000Z'),
    });
  });

  it('accepts a calendar-year selector', () => {
    expect(parseChatDateWindow('D2026', 'UTC')).toEqual({
      after: new Date('2026-01-01T00:00:00.000Z'),
      before: new Date('2027-01-01T00:00:00.000Z'),
    });
  });

  it('accepts the final month of a calendar year', () => {
    expect(parseChatDateWindow('D2026-12', 'UTC')).toEqual({
      after: new Date('2026-12-01T00:00:00.000Z'),
      before: new Date('2027-01-01T00:00:00.000Z'),
    });
  });
  it('accepts a closed single-day range and a leap-day selector', () => {
    expect(parseChatDateWindow('D2026-09-10..2026-09-10', 'UTC')).toEqual({
      after: new Date('2026-09-10T00:00:00.000Z'),
      before: new Date('2026-09-11T00:00:00.000Z'),
    });
    expect(parseChatDateWindow('D2024-02-29', 'UTC')).toEqual({
      after: new Date('2024-02-29T00:00:00.000Z'),
      before: new Date('2024-03-01T00:00:00.000Z'),
    });
  });
  it('resolves each local midnight with the applicable daylight-saving offset', () => {
    expect(
      parseChatDateWindow('D2026-03-08..2026-03-09', 'America/New_York'),
    ).toEqual({
      after: new Date('2026-03-08T05:00:00.000Z'),
      before: new Date('2026-03-10T04:00:00.000Z'),
    });
  });

  it('leaves open bounds absent and reads a trailing row or message member separately', () => {
    expect(parseChatDateWindow('D2026-09-01..,21-40', 'UTC')).toEqual({
      after: new Date('2026-09-01T00:00:00.000Z'),
      before: undefined,
    });
    expect(parseChatDateWindow('D..2026-09-01,M120-200', 'UTC')).toEqual({
      after: undefined,
      before: new Date('2026-09-02T00:00:00.000Z'),
    });
  });
  it('returns null for an empty selector or one without a date member', () => {
    expect(parseChatDateWindow('')).toBeNull();
    expect(parseChatDateWindow(',1-3')).toBeNull();
    expect(parseChatDateWindow('M120-200')).toBeNull();
  });

  it('finds the first instant of a date when local midnight is skipped', () => {
    expect(parseChatDateWindow('D2024-03-31', 'Asia/Beirut')?.after).toEqual(
      new Date('2024-03-30T22:00:00.000Z'),
    );
  });

  it('accepts the lower-case date unit', () => {
    expect(parseChatDateWindow('d2026-09', 'UTC')).toEqual({
      after: new Date('2026-09-01T00:00:00.000Z'),
      before: new Date('2026-10-01T00:00:00.000Z'),
    });
  });

  it.each([
    'D2026-13',
    'D2026-02-30',
    'D2026-10-01..2026-09-01',
    'D2026-09..2026-08',
    'D2026-09-01...2026-09-02',
    'D2026-09junk',
    'D2026-09-01..2026-09-01x',
    'D2026-13..2026-09',
    'D2026-09..2026-13',
    'D2026-09-00',
    'D..',
  ])('refuses invalid date selector %s with accepted forms', (selector) => {
    try {
      parseChatDateWindow(selector, 'UTC');
      throw new Error('Expected invalid date window');
    } catch (error) {
      expect(error).toBeInstanceOf(NativeFileError);

      if (!(error instanceof Error)) throw error;

      expect(error.message).toContain('D<date>..<date>');
    }
  });

  it('rejects date members with trailing or embedded syntax', () => {
    for (const selector of [
      'D2026junk-09',
      'D2026-09..2026-10tail',
      'D2026-09....2026-10',
      'D2026-09..2026-10..',
    ]) {
      expect(() => parseChatDateWindow(selector, 'UTC')).toThrow(
        NativeFileError,
      );
    }
  });

  it('rejects invalid open bounds and an empty two-sided date range', () => {
    for (const selector of ['D2026-13..', 'D..2026-02-30', 'D..']) {
      expect(() => parseChatDateWindow(selector, 'UTC')).toThrow(
        NativeFileError,
      );
    }
  });
});
