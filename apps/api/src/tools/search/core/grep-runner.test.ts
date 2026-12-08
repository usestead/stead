import { describe, expect, it } from 'vitest';

import { grepInputSchema } from './grep-runner';

const validInput = {
  patterns: ['needle'],
};

describe('grep runner input schema', () => {
  it('accepts a limit only as an integer from one through twenty', () => {
    expect(grepInputSchema.safeParse({ ...validInput, limit: 1 }).success).toBe(
      true,
    );
    expect(
      grepInputSchema.safeParse({ ...validInput, limit: 20 }).success,
    ).toBe(true);
    expect(grepInputSchema.safeParse({ ...validInput, limit: 0 }).success).toBe(
      false,
    );
    expect(
      grepInputSchema.safeParse({ ...validInput, limit: 21 }).success,
    ).toBe(false);
    expect(
      grepInputSchema.safeParse({ ...validInput, limit: 1.5 }).success,
    ).toBe(false);
  });

  it('bounds pattern count and pattern length', () => {
    expect(grepInputSchema.safeParse({ patterns: [] }).success).toBe(false);
    expect(
      grepInputSchema.safeParse({
        patterns: Array.from({ length: 8 }, () => 'x'),
      }).success,
    ).toBe(true);
    expect(
      grepInputSchema.safeParse({
        patterns: Array.from({ length: 9 }, () => 'x'),
      }).success,
    ).toBe(false);
    expect(
      grepInputSchema.safeParse({ patterns: ['x'.repeat(512)] }).success,
    ).toBe(true);
    expect(
      grepInputSchema.safeParse({ patterns: ['x'.repeat(513)] }).success,
    ).toBe(false);
    expect(grepInputSchema.safeParse({ patterns: [''] }).success).toBe(false);
  });

  it('bounds objective length and rejects unknown keys', () => {
    expect(
      grepInputSchema.safeParse({ ...validInput, objective: 'x'.repeat(2000) })
        .success,
    ).toBe(true);
    expect(
      grepInputSchema.safeParse({ ...validInput, objective: 'x'.repeat(2001) })
        .success,
    ).toBe(false);
    expect(
      grepInputSchema.safeParse({ ...validInput, objective: '' }).success,
    ).toBe(false);
    expect(
      grepInputSchema.safeParse({ ...validInput, extra: true }).success,
    ).toBe(false);
  });
  it('bounds the number and spelling of scopes', () => {
    expect(
      grepInputSchema.safeParse({
        ...validInput,
        scopes: Array.from({ length: 16 }, () => 'machine://devl/app'),
      }).success,
    ).toBe(true);
    expect(
      grepInputSchema.safeParse({
        ...validInput,
        scopes: Array.from({ length: 17 }, () => 'machine://devl/app'),
      }).success,
    ).toBe(false);
    expect(
      grepInputSchema.safeParse({ ...validInput, scopes: [''] }).success,
    ).toBe(false);
  });
});
