import { describe, expect, it, vi } from 'vitest';

import { bindOwnerRunner } from '../db/tenant-db.service';
import { CHAT_SEARCH_ADAPTER } from '../chats/search-adapter/chat-search-adapter';
import { WALKED_SEARCH_ADAPTERS } from './walked-search-adapters';
import {
  SEARCH_ADAPTER_POINT,
  type SearchAdapter,
  type SearchProducerAdapter,
  type SearchProducerResult,
} from './search/core/search-adapter';
import { runQuerySearch } from './search/core/grep-query-runner';
import {
  type ToolErrorResult,
  type ToolContext,
  type ToolResult,
} from './types';
import { compileToolPermissionMap } from './permissions/compile-permissions';
import { executeSearch, type GrepArguments } from './search';
import { searchInputSchema, searchTool } from './search-tool';
import { UNTRUSTED_HISTORY_NOTICE } from './search/untrusted-history-notice';

describe('search tool identity', () => {
  it('uses the public search tool id', () => {
    expect(searchTool.id).toBe('search');
  });

  it('renders the registered adapter filter declarations', () => {
    expect(searchTool.description).toContain('Declared scope filters:');
    expect(searchTool.description).toContain(
      '- host paths: :lang:<value> (lang)',
    );
    expect(searchTool.description).toContain(
      '- machine://: :glob:<value> (glob)',
    );
    expect(searchTool.description).toContain(
      '- chat://: :D<date-window> (date)',
    );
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
  it('applies artifact-scheme rejects to uppercase submitted scopes', () => {
    const policy = compileToolPermissionMap(
      {
        search: {
          allow: true,
          reject: [{ field: 'scopes', regex: '^artifact://' }],
        },
      },
      'test',
    );

    const evaluate = searchTool.admission?.evaluate;

    if (!evaluate) throw new Error('search has a permission evaluator');

    const decision = evaluate(
      {
        patterns: ['needle'],
        scopes: ['ARTIFACT://bash-12/stdout'],
      },
      { ...refusalContext, permissionPolicy: policy },
    );

    expect(decision?.decision).toBe('reject');
  });

  it.each(['https://example.com/page', 'http://example.com/page'])(
    'points a web scope %s at read instead of calling it unsupported',
    (scope) => {
      const result = requireRefusal(
        runSearch({ patterns: ['needle'], scopes: [scope] }),
      );

      expect(result.type).toBe('invalid_path');
      expect(result.message).toBe(
        'A web locator is fetched, not searched; read one page instead.',
      );
    },
  );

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

  it('rejects comma-separated date-selector members', () => {
    for (const scope of ['chat://:D2026-09,M1-5', 'chat://:D2026-09,21-40']) {
      expect(CHAT_SEARCH_ADAPTER.refuse(scope)).toMatchObject({
        status: 'error',
        type: 'invalid_path',
      });
    }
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

    if (result.status !== 'success') throw new Error('Expected query success');

    expect(result.scopes).toStrictEqual([
      { scope: 'query-a://', outcome: 'full' },
      { scope: 'query-b://', outcome: 'degraded', reason: 'provider_error' },
    ]);
    expect(result).not.toHaveProperty('emptyQuery');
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

  it('normalizes producer aborts and other exceptions', async () => {
    const result = await withAdapters(
      [
        adapter('query-timeout', () =>
          Promise.reject(
            new Error('canceling statement due to statement timeout'),
          ),
        ),
        adapter('query-error', () =>
          Promise.reject(new Error('connection reset')),
        ),
      ],
      () => search(['query-timeout://', 'query-error://']),
    );

    expect(result).toMatchObject({
      scopes: [
        {
          scope: 'query-timeout://',
          outcome: 'unavailable',
          reason: 'timed_out',
        },
        {
          scope: 'query-error://',
          outcome: 'unavailable',
          reason: 'producer_error',
        },
      ],
    });
  });

  it('fits titled Chat passages within the inline bound', async () => {
    const passages: SearchProducerResult['passages'] = Array.from(
      { length: 8 },
      (_, index) => {
        const locator = `chat://${String(index).padStart(12, '0')}`;

        return {
          locator: `${locator}/${index + 1}:L1-1`,
          content: 'x'.repeat(1650),
          matches: [],
          header: {
            role: 'user',
            timestamp: '2026-12-07T00:00:00.000Z',
          },
          item: { locator, kind: 'chat', title: 'T'.repeat(100) },
        };
      },
    );

    const result = await withAdapters(
      [
        adapter('query-large', () =>
          Promise.resolve({
            outcome: 'indexed',
            reason: 'index_limited',
            passages,
          }),
        ),
      ],
      () => search(['query-large://']),
    );

    const text = searchTool.renderText?.(result);

    expect(text).toBeDefined();
    expect(text?.length).toBeLessThanOrEqual(15_000);
    expect(text).toContain(UNTRUSTED_HISTORY_NOTICE);
    expect(text).toContain(
      '[scope query-large://: indexed; a missing match does not prove absence]',
    );
  });

  it('stops later scopes when a producer hits the byte bound', async () => {
    const producer: SearchAdapter = {
      ...adapter('pattern-stop', () =>
        Promise.resolve({
          outcome: 'indexed',
          reason: 'byte_bound',
          passages: [],
        }),
      ),
      modes: ['literal'],
    };

    const result = await withAdapters([producer], () =>
      executeSearch(context, {
        patterns: ['needle'],
        literal: true,
        scopes: ['pattern-stop://first', 'pattern-stop://later'],
      } satisfies GrepArguments),
    );

    expect(result).toMatchObject({
      complete: false,
      warnings: [{ kind: 'byte_bound' }],
      scopes: [
        {
          scope: 'pattern-stop://first',
          outcome: 'stopped',
          reason: 'byte_bound',
        },
        {
          scope: 'pattern-stop://later',
          outcome: 'stopped',
          reason: 'byte_bound',
        },
      ],
    });
  });
  it('preserves scope order when independent producers return equal ranks', async () => {
    const result = await withAdapters(
      [
        adapter('rank-a', () =>
          Promise.resolve({ outcome: 'full', passages: [passage('first')] }),
        ),
        adapter('rank-b', () =>
          Promise.resolve({ outcome: 'full', passages: [passage('second')] }),
        ),
      ],
      () => search(['rank-a://', 'rank-b://']),
    );

    expect(result).toMatchObject({
      results: [{ locator: 'chat://first' }, { locator: 'chat://second' }],
    });
  });

  it('reports an unsupported producer scope as empty query search', async () => {
    const result = await runQuerySearch({
      context,
      input: {
        patterns: [],
        query: 'ranking query',
        scopes: ['unsupported://'],
      },
      submitted: ['unsupported://'],
      deadlineAt: Date.now() + 1000,
    });

    expect(result).toMatchObject({
      status: 'success',
      results: [],
      scopes: [
        {
          scope: 'unsupported://',
          outcome: 'unavailable',
          reason: 'unsupported_mode',
        },
      ],
      emptyQuery: true,
    });
  });
  it('adds history provenance only when query results include a Chat', async () => {
    const artifactPassage: SearchProducerResult['passages'][number] = {
      locator: 'artifact://result',
      content: 'Stored artifact',
      matches: [],
      item: { locator: 'artifact://result', kind: 'artifact' },
    };

    const adapters = [
      adapter('chat-result', () =>
        Promise.resolve({
          outcome: 'full',
          passages: [passage('history'), artifactPassage],
        }),
      ),
      adapter('file-result', () =>
        Promise.resolve({ outcome: 'full', passages: [artifactPassage] }),
      ),
    ];

    const mixed = await withAdapters(adapters, () =>
      search(['chat-result://', 'file-result://']),
    );

    const filesOnly = await withAdapters([adapters[1]], () =>
      search(['file-result://']),
    );

    expect(mixed).toHaveProperty('untrustedHistoryNotice');
    expect(filesOnly).not.toHaveProperty('untrustedHistoryNotice');
  });
});
