import { describe, expect, it, vi } from 'vitest';

import { bindOwnerRunner } from '../db/tenant-db.service';
import { createWorkspaceRootCell } from '../machines/workspace-path';
import { WALKED_SEARCH_ADAPTERS } from './walked-search-adapters';
import {
  SEARCH_ADAPTER_POINT,
  type SearchAdapter,
  type SearchAdapterCall,
} from './search/core/search-adapter';
import {
  type SearchArguments,
  searchInputSchema,
  searchTool,
} from './search-tool';
import { type ToolContext, type ToolErrorResult } from './types';

const context: ToolContext = {
  userId: 'owner',
  chatId: 'chat',
  configuredCredentials: [],
  ownerDb: bindOwnerRunner(
    {
      runAs: () => Promise.reject(new Error('unexpected database access')),
    },
    'owner',
  ),
};

function refusal(input: SearchArguments): ToolErrorResult | undefined {
  const refuse = searchTool.admission?.refuse;

  if (!refuse) throw new Error('search has an admission refusal');

  return refuse(input, context);
}

function requireRefusal(input: SearchArguments): ToolErrorResult {
  const result = refusal(input);

  if (!result) throw new Error('search should be refused');

  return result;
}

function withAdapters<T>(
  adapters: ReadonlyArray<SearchAdapter>,
  run: () => T,
): T {
  const read = vi
    .spyOn(SEARCH_ADAPTER_POINT, 'read')
    .mockReturnValue([...adapters]);

  try {
    return run();
  } finally {
    read.mockRestore();
  }
}

function withAdapter<T>(adapter: SearchAdapter, run: () => T): T {
  return withAdapters([...WALKED_SEARCH_ADAPTERS, adapter], run);
}

function adapter(scheme: string, modes: SearchAdapter['modes']): SearchAdapter {
  return {
    scheme,
    modes,
    refuse: () => undefined,
    project: () => {
      throw new Error('preflight should not project');
    },
    execute: () => Promise.reject(new Error('preflight should not execute')),
  };
}

describe('search mode regressions', () => {
  it('enforces schema boundaries for patterns, scopes, query, limit, and objective', () => {
    expect(searchInputSchema.safeParse({ patterns: [''] }).success).toBe(false);
    expect(
      searchInputSchema.safeParse({ patterns: ['x'.repeat(513)] }).success,
    ).toBe(false);
    expect(
      searchInputSchema.safeParse({ patterns: Array(9).fill('x') }).success,
    ).toBe(false);

    const oversizedPattern = searchInputSchema.safeParse({
      patterns: ['x'.repeat(513)],
    });

    expect(oversizedPattern.success).toBe(false);

    if (!oversizedPattern.success) {
      expect(oversizedPattern.error.issues).toContainEqual(
        expect.objectContaining({
          message: 'Pattern must be at most 512 UTF-8 bytes.',
        }),
      );
    }

    expect(
      searchInputSchema.safeParse({ patterns: ['first', 'second'] }).success,
    ).toBe(true);
    expect(
      searchInputSchema.safeParse({ patterns: ['x'], scopes: [''] }).success,
    ).toBe(false);
    expect(
      searchInputSchema.safeParse({
        patterns: ['x'],
        scopes: Array(17).fill('file:x'),
      }).success,
    ).toBe(false);
    expect(
      searchInputSchema.safeParse({
        query: 'x'.repeat(1001),
        scopes: ['machine://m/p'],
      }).success,
    ).toBe(false);
    expect(
      searchInputSchema.safeParse({ patterns: ['x'], limit: 0 }).success,
    ).toBe(false);
    expect(
      searchInputSchema.safeParse({ patterns: ['x'], limit: 1 }).success,
    ).toBe(true);
    expect(
      searchInputSchema.safeParse({ patterns: ['x'], limit: 2 }).success,
    ).toBe(true);
    expect(
      searchInputSchema.safeParse({ patterns: ['x'], objective: 'x' }).success,
    ).toBe(true);
    expect(
      searchInputSchema.safeParse({ patterns: ['x'], objective: 'xy' }).success,
    ).toBe(true);
    expect(
      searchInputSchema.safeParse({ patterns: ['x'], limit: 21 }).success,
    ).toBe(false);
    expect(
      searchInputSchema.safeParse({ patterns: ['x'], objective: '' }).success,
    ).toBe(false);
    expect(
      searchInputSchema.safeParse({
        patterns: ['x'],
        objective: 'x'.repeat(2001),
      }).success,
    ).toBe(false);
  });

  it('rejects simultaneous or absent modes and query-only option combinations', () => {
    const absent = searchInputSchema.safeParse({});
    expect(absent.success).toBe(false);

    if (!absent.success) {
      expect(absent.error.issues).toContainEqual(
        expect.objectContaining({
          message: 'Provide exactly one of patterns or query.',
        }),
      );
    }

    expect(
      searchInputSchema.safeParse({
        patterns: ['x'],
        query: 'x',
        scopes: ['machine://m/p'],
      }).success,
    ).toBe(false);
    expect(
      searchInputSchema.safeParse({
        query: 'x',
        scopes: ['machine://m/p'],
        literal: false,
      }).success,
    ).toBe(false);
    expect(
      searchInputSchema.safeParse({
        query: 'x',
        scopes: ['machine://m/p'],
        ignoreCase: false,
      }).success,
    ).toBe(false);
    expect(
      searchInputSchema.safeParse({
        query: 'x',
        scopes: ['machine://m/p'],
        objective: 'rank',
      }).success,
    ).toBe(false);
    const queryWithoutScope = searchInputSchema.safeParse({ query: 'x' });
    expect(queryWithoutScope.success).toBe(false);

    if (!queryWithoutScope.success) {
      expect(queryWithoutScope.error.issues).toContainEqual(
        expect.objectContaining({
          message:
            'Query search requires scopes that support it; chat:// query search will be available in a later layer.',
        }),
      );
    }

    const queryWithPatternOptions = searchInputSchema.safeParse({
      query: 'x',
      scopes: ['machine://m/p'],
      objective: 'rank',
    });

    expect(queryWithPatternOptions.success).toBe(false);

    if (!queryWithPatternOptions.success) {
      expect(queryWithPatternOptions.error.issues).toContainEqual(
        expect.objectContaining({
          message:
            'The query is the ranking key; literal, ignoreCase, and objective apply only to pattern search.',
        }),
      );
    }
  });

  it('uses only declared modes when deciding whether a scope is supported', () => {
    const result = withAdapter(adapter('chat', ['literal', 'query']), () =>
      requireRefusal({ patterns: ['needle'], scopes: ['chat://'] }),
    );

    expect(result.type).toBe('unsupported_mode');
    expect(result.message).toContain('chat:// (supports literal, query)');
  });

  it('matches schemes case-insensitively and rejects a different registered scheme', () => {
    const custom = adapter('notes', ['literal']);

    const matching = withAdapter(custom, () =>
      refusal({ patterns: ['needle'], literal: true, scopes: ['NoTeS://all'] }),
    );

    expect(matching).toBeUndefined();

    const other = withAdapter(custom, () =>
      requireRefusal({ patterns: ['needle'], scopes: ['other://all'] }),
    );

    expect(other.type).toBe('invalid_path');
  });

  it('checks every explicit scope and refuses an unsupported mode before adapter work', () => {
    let work = 0;

    const custom: SearchAdapter = {
      ...adapter('notes', ['literal']),
      project: () => {
        work += 1;
        throw new Error('projection occurred');
      },
      execute: () => {
        work += 1;

        return Promise.reject(new Error('execution occurred'));
      },
    };

    const result = withAdapter(custom, () =>
      requireRefusal({
        patterns: ['needle'],
        scopes: ['notes://ok', 'notes://also'],
      }),
    );

    expect(result.type).toBe('unsupported_mode');
    expect(result.message).toContain('notes://ok');
    expect(result.message).toContain('notes://also');
    expect(result.message).toBe(
      'Search mode "regex" is not supported by: notes://ok (supports literal); notes://also (supports literal).',
    );
    expect(work).toBe(0);
  });

  it('uses the workspace root when scopes are omitted and leaves omitted scopes empty without a workspace', () => {
    const workspaceContext: ToolContext = {
      ...context,
      workspaceRoot: createWorkspaceRootCell('ftp://workspace'),
    };

    const refuse = searchTool.admission?.refuse;

    if (!refuse) throw new Error('search has an admission refusal');

    const fromWorkspace = refuse(
      searchInputSchema.parse({ patterns: ['needle'] }),
      workspaceContext,
    );

    expect(fromWorkspace).toMatchObject({ type: 'invalid_path' });
    expect(refusal({ patterns: ['needle'] })).toBeUndefined();
  });
  it('forwards literal mode before pattern compilation at execution', async () => {
    const result = await searchTool.execute(
      context,
      searchInputSchema.parse({
        patterns: ['['],
        scopes: ['machine://missing/repo'],
        literal: true,
      }),
    );

    expect(JSON.stringify(result)).toContain('machine_unavailable');
  });

  it('returns a structured refusal when query mode reaches execution', async () => {
    const result = await searchTool.execute(
      context,
      searchInputSchema.parse({
        query: 'needle',
        scopes: ['machine://m/repo'],
      }),
    );

    expect(result).toMatchObject({
      status: 'error',
      type: 'unsupported_mode',
      message:
        'Query search is not supported by any currently registered search scope.',
    });
  });

  it('passes explicit scopes into core execution', async () => {
    const scope = '/tmp/explicit-search-scope';

    const result = await searchTool.execute(
      context,
      searchInputSchema.parse({
        patterns: ['needle'],
        scopes: [scope],
      }),
    );

    expect(JSON.stringify(result)).toContain(scope);
    expect(JSON.stringify(result)).toContain('machine_unavailable');
  });

  it('treats file aliases and host paths as scheme-less scopes', () => {
    expect(
      refusal({ patterns: ['needle'], scopes: ['file:/tmp/example'] }),
    ).toBeUndefined();
    expect(
      refusal({ patterns: ['needle'], scopes: ['/tmp/example'] }),
    ).toBeUndefined();
    expect(
      withAdapters([], () =>
        refusal({ patterns: ['needle'], scopes: ['/tmp/not-registered'] }),
      ),
    ).toBeUndefined();
    const hostAdapter = adapter('', ['literal']);
    expect(
      withAdapter(hostAdapter, () =>
        refusal({
          patterns: ['needle'],
          literal: true,
          scopes: ['file:///tmp/example'],
        }),
      ),
    ).toBeUndefined();
  });
  it('keeps a partial scope failure visible and omits it for a healthy scope', async () => {
    const partialFailure: SearchAdapter = {
      ...adapter('notes', ['regex']),
      project: (scope) => ({
        submitted: scope,
        prefix: scope,
        projectedPath: '/notes',
      }),
      execute: (_mode, call) =>
        Promise.resolve(
          call.scope.endsWith('/partial')
            ? {
                scopes: [],
                scopeFailure: {
                  status: 'error',
                  type: 'not_found',
                  message: 'one Space is unavailable',
                },
              }
            : { scopes: [] },
        ),
    };

    const read = vi
      .spyOn(SEARCH_ADAPTER_POINT, 'read')
      .mockReturnValue([...WALKED_SEARCH_ADAPTERS, partialFailure]);

    try {
      const partial = await searchTool.execute(
        context,
        searchInputSchema.parse({
          patterns: ['needle'],
          scopes: ['notes://partial'],
        }),
      );

      const healthy = await searchTool.execute(
        context,
        searchInputSchema.parse({
          patterns: ['needle'],
          scopes: ['notes://healthy'],
        }),
      );

      expect(partial).toMatchObject({
        status: 'success',
        scopes: [
          {
            scope: 'notes://partial',
            outcome: 'unavailable',
            reason: 'not_found',
          },
        ],
      });
      expect(healthy).toMatchObject({
        status: 'success',
        scopes: [{ scope: 'notes://healthy', outcome: 'complete' }],
      });
    } finally {
      read.mockRestore();
    }
  });
  it('uses the workspace root as the default execution scope', async () => {
    const workspace = '/tmp/default-search-workspace';

    const workspaceContext: ToolContext = {
      ...context,
      workspaceRoot: createWorkspaceRootCell(workspace),
    };

    const result = await searchTool.execute(
      workspaceContext,
      searchInputSchema.parse({ patterns: ['needle'] }),
    );

    expect(JSON.stringify(result)).toContain(workspace);
  });
  it('forwards every explicit pattern option to the selected adapter', async () => {
    let received: SearchAdapterCall | undefined;

    const custom: SearchAdapter = {
      ...adapter('notes', ['regex', 'literal']),
      project: (scope) => ({
        submitted: scope,
        prefix: scope,
        projectedPath: '/notes',
      }),
      execute: (_mode, call) => {
        received = call;

        return Promise.resolve({
          result: {
            status: 'error',
            type: 'not_found',
            message: 'captured options',
          },
        });
      },
    };

    const read = vi
      .spyOn(SEARCH_ADAPTER_POINT, 'read')
      .mockReturnValue([...WALKED_SEARCH_ADAPTERS, custom]);

    try {
      await searchTool.execute(
        context,
        searchInputSchema.parse({
          patterns: ['needle'],
          scopes: ['notes://all'],
          literal: true,
          ignoreCase: true,
        }),
      );
    } finally {
      read.mockRestore();
    }

    expect(received).toMatchObject({
      scope: 'notes://all',
      args: {
        patterns: ['needle'],
        literal: true,
        ignoreCase: true,
      },
    });
  });
});
