import { describe, expect, it, vi } from 'vitest';

import { bindOwnerRunner } from '../db/tenant-db.service';
import { WALKED_SEARCH_ADAPTERS } from './walked-search-adapters';
import {
  SEARCH_ADAPTER_POINT,
  type SearchAdapter,
  type SearchProducerAdapter,
  type SearchProducerResult,
} from './search/core/search-adapter';
import {
  type ToolErrorResult,
  type ToolContext,
  type ToolResult,
} from './types';
import { compileToolPermissionMap } from './permissions/compile-permissions';
import { executeSearch, type GrepArguments } from './search';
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

describe('query search producers', () => {
  const context: ToolContext = {
    userId: 'owner',
    chatId: 'chat',
    configuredCredentials: [],
    ownerDb: bindOwnerRunner(
      {
        runAs: () =>
          Promise.reject(
            new Error('fake query producers do not use the database'),
          ),
      },
      'owner',
    ),
    permissionPolicy: compileToolPermissionMap(
      { read: { allow: true } },
      'search-test',
    ),
  };

  function adapter(
    scheme: string,
    produce: SearchProducerAdapter['produce'],
  ): SearchAdapter {
    return {
      source: 'producer',
      scheme,
      modes: ['query'],
      refuse: () => undefined,
      project: (scope) => ({ submitted: scope, prefix: scope }),
      produce,
    };
  }

  function passage(id: string): SearchProducerResult['passages'][number] {
    const locator = `chat://${id}`;

    return {
      locator: `${locator}/1:L1-1`,
      content: id,
      matches: [],
      item: { locator, kind: 'chat' },
    };
  }

  async function withAdapters<T>(
    adapters: ReadonlyArray<SearchAdapter>,
    callback: () => Promise<T>,
  ): Promise<T> {
    const read = vi
      .spyOn(SEARCH_ADAPTER_POINT, 'read')
      .mockReturnValue([...WALKED_SEARCH_ADAPTERS, ...adapters]);

    try {
      return await callback();
    } finally {
      read.mockRestore();
    }
  }

  function search(
    scopes: ReadonlyArray<string>,
    timeoutMs?: number,
  ): Promise<ToolResult> {
    return executeSearch(
      { ...context, ...(timeoutMs !== undefined && { timeoutMs }) },
      {
        patterns: [],
        query: 'ranking query',
        scopes: [...scopes],
      } satisfies GrepArguments,
    );
  }

  it('merges producer ranks with RRF, preserving scope order for ties without scores', async () => {
    const result = await withAdapters(
      [
        adapter('query-a', () =>
          Promise.resolve({
            outcome: 'full',
            passages: [passage('first'), passage('shared')],
          }),
        ),
        adapter('query-b', () =>
          Promise.resolve({
            outcome: 'degraded',
            reason: 'provider_error',
            passages: [passage('shared'), passage('last')],
          }),
        ),
      ],
      () => search(['query-a://', 'query-b://']),
    );

    expect(result).toMatchObject({
      results: [
        { locator: 'chat://shared' },
        { locator: 'chat://first' },
        { locator: 'chat://last' },
      ],
      scopes: [{ outcome: 'full' }, { outcome: 'degraded' }],
    });
    expect(JSON.stringify(result)).not.toContain('score');
  });

  it('keeps fast query scopes when a producer misses the call deadline', async () => {
    vi.useFakeTimers();

    try {
      const resultPromise = withAdapters(
        [
          adapter('query-slow', () => {
            const { promise, resolve } =
              Promise.withResolvers<SearchProducerResult>();

            setTimeout(
              () => resolve({ outcome: 'full', passages: [passage('late')] }),
              20,
            );

            return promise;
          }),
          adapter('query-fast', () =>
            Promise.resolve({
              outcome: 'full',
              passages: [passage('ready')],
            }),
          ),
        ],
        () => search(['query-slow://', 'query-fast://'], 5),
      );

      await vi.advanceTimersByTimeAsync(6);
      const result = await resultPromise;

      expect(result).toMatchObject({
        results: [{ locator: 'chat://ready' }],
        scopes: [
          {
            scope: 'query-slow://',
            outcome: 'unavailable',
            reason: 'deadline',
          },
          { scope: 'query-fast://', outcome: 'full' },
        ],
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('names pattern search as the exact-text follow-up when no query matches', async () => {
    const result = await withAdapters(
      [
        adapter('query-empty', () =>
          Promise.resolve({
            outcome: 'full',
            passages: [],
          }),
        ),
      ],
      () => search(['query-empty://']),
    );

    expect(result).toHaveProperty('emptyQuery', true);
    expect(
      searchTool.renderText?.({ status: 'success', emptyQuery: true }),
    ).toContain(
      'No ranked match. A query search does not prove absence; use a pattern search to check exact text.',
    );
  });
});
