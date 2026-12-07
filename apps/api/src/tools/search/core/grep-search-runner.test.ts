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
});
