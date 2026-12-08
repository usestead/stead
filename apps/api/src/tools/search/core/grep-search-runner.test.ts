import type { GrepPassage } from '@workspace/native-file-tools';
import { describe, expect, it, vi } from 'vitest';

import { bindOwnerRunner } from '../../../db/tenant-db.service';
import { compileToolPermissionMap } from '../../permissions/compile-permissions';
import type { ToolContext, ToolResult } from '../../types';
import { executeSearch } from './grep-search-runner';
import {
  SEARCH_ADAPTER_POINT,
  type SearchAdapter,
  type SearchProducerAdapter,
  type SearchProducerResult,
} from './search-adapter';

const context: ToolContext = {
  configuredCredentials: [],
  userId: 'owner-a',
  chatId: 'chat-a',
  permissionPolicy: compileToolPermissionMap(
    {
      search: { allow: true },
      read: { allow: true },
    },
    'test',
  ),
  ownerDb: bindOwnerRunner(
    {
      runAs: () =>
        Promise.reject(new Error('search does not query the database')),
    },
    'owner-a',
  ),
};

const chatPassage: GrepPassage = {
  locator: 'chat://chat-a/1:L1',
  content: 'Owner message',
  matches: [1],
  item: { locator: 'chat://chat-a', kind: 'chat' },
  header: { role: 'user', timestamp: '2026-12-07T12:00:00.000Z' },
};

function producer(
  produce: Extract<SearchAdapter, { source: 'producer' }>['produce'],
): SearchAdapter {
  return {
    source: 'producer',
    scheme: 'chat',
    modes: ['query', 'regex', 'literal'],
    refuse: () => undefined,
    project: (scope) => ({
      submitted: scope,
      prefix: scope,
      projectedPath: scope,
    }),
    produce,
  };
}

function successful(result: ToolResult) {
  if (result.status !== 'success')
    throw new Error(`expected success, got ${result.type}`);

  return result;
}

describe('executeSearch producer dispatch', () => {
  it('passes query ranking arguments and exposes chat provenance', async () => {
    const produce = vi
      .fn<SearchProducerAdapter['produce']>()
      .mockResolvedValue({ outcome: 'complete', passages: [chatPassage] });

    const read = vi
      .spyOn(SEARCH_ADAPTER_POINT, 'read')
      .mockReturnValue([producer(produce)]);

    try {
      const result = successful(
        await executeSearch(context, {
          patterns: [],
          query: 'deployment decision',
          scopes: ['CHAT://chat-a'],
        }),
      );

      expect(produce).toHaveBeenCalledWith(
        'query',
        expect.objectContaining({
          scope: 'CHAT://chat-a',
          args: {
            patterns: [],
            literal: false,
            ignoreCase: false,
            query: 'deployment decision',
          },
        }),
      );
      expect(result).toMatchObject({
        scopes: [{ scope: 'CHAT://chat-a', outcome: 'complete' }],
        results: [{ locator: 'chat://chat-a' }],
      });

      expect(result).toHaveProperty('untrustedHistoryNotice');
    } finally {
      read.mockRestore();
    }
  });
  it('counts multiple messages from one Chat as one inline item', async () => {
    const produce = vi
      .fn<SearchProducerAdapter['produce']>()
      .mockResolvedValue({
        outcome: 'complete',
        passages: [
          chatPassage,
          {
            ...chatPassage,
            locator: 'chat://chat-a/2:L1',
            content: 'Another message',
          },
        ],
      });

    const read = vi
      .spyOn(SEARCH_ADAPTER_POINT, 'read')
      .mockReturnValue([producer(produce)]);

    try {
      const result = successful(
        await executeSearch(context, {
          patterns: [],
          query: 'message',
          scopes: ['chat://chat-a'],
          limit: 1,
        }),
      );

      expect(result).toHaveProperty('results.length', 1);
      expect(result).toHaveProperty('results.0.passages.length', 2);
    } finally {
      read.mockRestore();
    }
  });

  it('merges duplicate query hits across scopes and retains a failed scope report', async () => {
    const second: GrepPassage = {
      locator: 'chat://chat-b/2:L1',
      content: 'Another message',
      matches: [1],
    };

    const produce = vi.fn(
      (
        _mode: 'query',
        call: Parameters<SearchProducerAdapter['produce']>[1],
      ) =>
        call.scope.endsWith('first')
          ? Promise.resolve<SearchProducerResult>({
              outcome: 'complete',
              passages: [chatPassage],
            })
          : Promise.resolve<SearchProducerResult>({
              outcome: 'indexed',
              reason: 'index_only',
              passages: [chatPassage, second],
            }),
    );

    const read = vi
      .spyOn(SEARCH_ADAPTER_POINT, 'read')
      .mockReturnValue([producer(produce)]);

    try {
      const result = successful(
        await executeSearch(context, {
          patterns: [],
          query: 'message',
          scopes: ['chat://first', 'chat://second', 'unknown://scope'],
        }),
      );

      expect(result).toHaveProperty('results.length', 2);
      expect(result.scopes).toEqual([
        { scope: 'chat://first', outcome: 'complete' },
        { scope: 'chat://second', outcome: 'indexed', reason: 'index_only' },
        {
          scope: 'unknown://scope',
          outcome: 'unavailable',
          reason: 'unsupported_mode',
        },
      ]);
    } finally {
      read.mockRestore();
    }
  });

  it('reports a rejected producer as unavailable without hiding other scope results', async () => {
    const produce = vi.fn(
      (
        _mode: 'query',
        call: Parameters<SearchProducerAdapter['produce']>[1],
      ) =>
        call.scope === 'chat://broken'
          ? Promise.reject(new Error('backend failure'))
          : Promise.resolve<SearchProducerResult>({
              outcome: 'complete',
              passages: [chatPassage],
            }),
    );

    const read = vi
      .spyOn(SEARCH_ADAPTER_POINT, 'read')
      .mockReturnValue([producer(produce)]);

    try {
      const result = successful(
        await executeSearch(context, {
          patterns: [],
          query: 'message',
          scopes: ['chat://broken', 'chat://working'],
        }),
      );

      expect(result.scopes).toEqual([
        {
          scope: 'chat://broken',
          outcome: 'unavailable',
          reason: 'producer_error',
        },
        { scope: 'chat://working', outcome: 'complete' },
      ]);
      expect(result.results).toHaveLength(1);
    } finally {
      read.mockRestore();
    }
  });

  it('passes pattern mode and returns stopped producer metadata', async () => {
    const produce = vi
      .fn<SearchProducerAdapter['produce']>()
      .mockResolvedValue({
        outcome: 'stopped',
        reason: 'byte_bound',
        passages: [],
      });

    const read = vi
      .spyOn(SEARCH_ADAPTER_POINT, 'read')
      .mockReturnValue([producer(produce)]);

    try {
      const result = successful(
        await executeSearch(context, {
          patterns: ['needle'],
          literal: true,
          ignoreCase: true,
          scopes: ['chat://chat-a'],
        }),
      );

      expect(produce).toHaveBeenCalledWith(
        'literal',
        expect.objectContaining({
          args: { patterns: ['needle'], literal: true, ignoreCase: true },
        }),
      );
      expect(result).toMatchObject({
        complete: false,
        scopes: [
          { scope: 'chat://chat-a', outcome: 'stopped', reason: 'byte_bound' },
        ],
      });

      expect(result).toHaveProperty('warnings.0.kind', 'byte_bound');
    } finally {
      read.mockRestore();
    }
  });

  it('marks a query with no matching passages as empty', async () => {
    const produce = vi
      .fn<SearchProducerAdapter['produce']>()
      .mockResolvedValue({ outcome: 'complete', passages: [] });

    const read = vi
      .spyOn(SEARCH_ADAPTER_POINT, 'read')
      .mockReturnValue([producer(produce)]);

    try {
      const result = successful(
        await executeSearch(context, {
          patterns: [],
          query: 'missing phrase',
          scopes: ['chat://chat-a'],
        }),
      );

      expect(result).toHaveProperty('emptyQuery', true);
      expect(result.results).toEqual([]);
    } finally {
      read.mockRestore();
    }
  });

  it('keeps chat provenance when results also include non-chat passages', async () => {
    const nonChatPassage: GrepPassage = {
      locator: 'kb://note',
      content: 'Knowledge note',
      matches: [1],
    };

    const produce = vi
      .fn<SearchProducerAdapter['produce']>()
      .mockResolvedValue({
        outcome: 'complete',
        passages: [chatPassage, nonChatPassage],
      });

    const read = vi
      .spyOn(SEARCH_ADAPTER_POINT, 'read')
      .mockReturnValue([producer(produce)]);

    try {
      const result = successful(
        await executeSearch(context, {
          patterns: [],
          query: 'shared fact',
          scopes: ['chat://chat-a'],
        }),
      );

      expect(result).toHaveProperty('untrustedHistoryNotice');
      expect(result.results).toHaveLength(2);
    } finally {
      read.mockRestore();
    }
  });

  it('orders equally ranked query results by submitted scope', async () => {
    const produce = vi.fn(
      (_mode: 'query', call: Parameters<SearchProducerAdapter['produce']>[1]) =>
        Promise.resolve<SearchProducerResult>({
          outcome: 'complete',
          passages: [
            {
              ...chatPassage,
              locator: `${call.scope}/1:L1`,
              item: { locator: call.scope, kind: 'chat' },
            },
          ],
        }),
    );

    const read = vi
      .spyOn(SEARCH_ADAPTER_POINT, 'read')
      .mockReturnValue([producer(produce)]);

    try {
      const result = successful(
        await executeSearch(context, {
          patterns: [],
          query: 'shared fact',
          scopes: ['chat://first', 'chat://second'],
        }),
      );

      expect(result).toMatchObject({
        results: [{ locator: 'chat://first' }, { locator: 'chat://second' }],
      });
    } finally {
      read.mockRestore();
    }
  });

  it('orders aggregated query relevance scores using one-based ranks', async () => {
    const makePassage = (locator: string): GrepPassage => ({
      locator: `chat://${locator}/L1`,
      content: locator,
      matches: [1],
      item: { locator: `chat://${locator}`, kind: 'chat' },
    });

    const first = Array.from({ length: 14 }, () => makePassage('filler'));
    const second = Array.from({ length: 14 }, () => makePassage('filler'));
    first[0] = makePassage('alpha');
    first[3] = makePassage('beta');
    second[9] = makePassage('beta');
    second[13] = makePassage('alpha');

    const produce = vi.fn(
      (_mode: 'query', call: Parameters<SearchProducerAdapter['produce']>[1]) =>
        Promise.resolve<SearchProducerResult>({
          outcome: 'complete',
          passages: call.scope.endsWith('first') ? first : second,
        }),
    );

    const read = vi
      .spyOn(SEARCH_ADAPTER_POINT, 'read')
      .mockReturnValue([producer(produce)]);

    try {
      const result = successful(
        await executeSearch(context, {
          patterns: [],
          query: 'shared fact',
          scopes: ['chat://first', 'chat://second'],
        }),
      );

      const serialized = JSON.stringify(result.results);

      expect(serialized.indexOf('chat://beta')).toBeLessThan(
        serialized.indexOf('chat://alpha'),
      );
    } finally {
      read.mockRestore();
    }
  });

  it('settles a producer before its future deadline', async () => {
    vi.useFakeTimers();

    const produce = vi.fn(() => {
      const { promise, resolve } =
        Promise.withResolvers<SearchProducerResult>();

      setTimeout(
        () => resolve({ outcome: 'complete', passages: [chatPassage] }),
        5,
      );

      return promise;
    });

    const read = vi
      .spyOn(SEARCH_ADAPTER_POINT, 'read')
      .mockReturnValue([producer(produce)]);

    try {
      const pending = executeSearch(context, {
        patterns: [],
        query: 'slow response',
        scopes: ['chat://chat-a'],
      });

      await vi.advanceTimersByTimeAsync(5);

      const result = successful(await pending);

      expect(vi.getTimerCount()).toBe(0);

      expect(result.scopes).toMatchObject([{ outcome: 'complete' }]);
      expect(result.results).toHaveLength(1);
    } finally {
      read.mockRestore();
      vi.useRealTimers();
    }
  });
});
