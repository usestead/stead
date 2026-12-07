import { describe, expect, it, vi } from 'vitest';

import { bindOwnerRunner } from '../db/tenant-db.service';
import { WALKED_SEARCH_ADAPTERS } from './walked-search-adapters';
import {
  SEARCH_ADAPTER_POINT,
  type SearchAdapter,
} from './search/core/search-adapter';
import { type ToolErrorResult, type ToolContext } from './types';
import { searchInputSchema, searchTool } from './search-tool';

describe('search tool identity', () => {
  it('uses the public search tool id', () => {
    expect(searchTool.id).toBe('search');
  });
});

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

describe('search refusal before scope work', () => {
  const refusalContext: ToolContext = {
    userId: 'owner',
    chatId: 'chat',
    configuredCredentials: [],
    ownerDb: bindOwnerRunner(
      {
        runAs: () =>
          Promise.reject(new Error('search refusal never opens a transaction')),
      },
      'owner',
    ),
  };

  function runSearch(input: unknown): ToolErrorResult | undefined {
    const parsed = searchInputSchema.safeParse(input);

    if (!parsed.success) throw new Error('fixture input must parse');

    const refuse = searchTool.admission?.refuse;

    if (!refuse) throw new Error('search has an admission refusal');

    return refuse(parsed.data, refusalContext);
  }

  function requireRefusal(
    result: ToolErrorResult | undefined,
  ): ToolErrorResult {
    if (!result) throw new Error('search scope should be refused');

    return result;
  }

  function withChatAdapter<T>(callback: () => T): T {
    const adapter: SearchAdapter = {
      source: 'walked',
      scheme: 'chat',
      modes: ['literal', 'query'],
      refuse: () => undefined,
      project: () => {
        throw new Error('mode refusal must not project a scope');
      },
      execute: () =>
        Promise.reject(new Error('mode refusal must not execute a scope')),
    };

    const read = vi
      .spyOn(SEARCH_ADAPTER_POINT, 'read')
      .mockReturnValue([...WALKED_SEARCH_ADAPTERS, adapter]);

    try {
      return callback();
    } finally {
      read.mockRestore();
    }
  }

  it('refuses a query over a Machine path before admission or a file open', () => {
    const result = requireRefusal(
      withChatAdapter(() =>
        runSearch({
          query: 'needle',
          scopes: ['chat://', 'machine://devl/repo'],
        }),
      ),
    );

    expect(result.type).toBe('unsupported_mode');
    expect(result.message).toContain(
      'machine://devl/repo (supports regex, literal)',
    );
  });

  it('refuses an unregistered scheme before asking permission', () => {
    const result = requireRefusal(
      runSearch({
        patterns: ['needle'],
        scopes: ['ftp://host/path'],
      }),
    );

    expect(result.type).toBe('invalid_path');
    expect(result.message).toContain('ftp://host/path');
  });

  it('refuses a regular expression on the literal-only Chat adapter', () => {
    const result = requireRefusal(
      withChatAdapter(() =>
        runSearch({
          patterns: ['needle'],
          scopes: ['chat://'],
        }),
      ),
    );

    expect(result.type).toBe('unsupported_mode');
    expect(result.message).toContain('chat:// (supports literal, query)');
  });
});
