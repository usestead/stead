import { describe, expect, it } from 'vitest';

import { searchInputSchema } from './search-tool';

describe('search input', () => {
  it('refuses unknown properties', () => {
    expect(
      searchInputSchema.safeParse({ patterns: ['needle'], unknown: true })
        .success,
    ).toBe(false);
  });

  it('requires exactly one search mode', () => {
    expect(searchInputSchema.safeParse({}).success).toBe(false);
    expect(
      searchInputSchema.safeParse({
        patterns: ['needle'],
        query: 'needle',
        scopes: ['kb://'],
      }).success,
    ).toBe(false);
  });

  it('rejects objective and pattern-only options for query search', () => {
    for (const option of [
      { objective: 'relevance' },
      { literal: true },
      { ignoreCase: true },
    ]) {
      expect(
        searchInputSchema.safeParse({
          query: 'needle',
          scopes: ['chat://'],
          ...option,
        }).success,
      ).toBe(false);
    }
  });

  it('requires scopes for query search', () => {
    expect(searchInputSchema.safeParse({ query: 'needle' }).success).toBe(
      false,
    );
  });

  it('bounds pattern length by UTF-8 bytes', () => {
    expect(
      searchInputSchema.safeParse({ patterns: ['é'.repeat(256)] }).success,
    ).toBe(true);
    expect(
      searchInputSchema.safeParse({ patterns: ['é'.repeat(257)] }).success,
    ).toBe(false);
  });
});
