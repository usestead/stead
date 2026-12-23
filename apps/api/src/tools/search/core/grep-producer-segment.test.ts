import type { GrepBudget } from '@workspace/native-file-tools';
import { DrizzleQueryError } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';

import { bindOwnerRunner } from '../../../db/tenant-db.service';
import type { ToolContext } from '../../types';
import {
  producerAdapterForScope,
  producerErrorReason,
  runProducerSegment,
} from './grep-producer-segment';
import {
  SEARCH_ADAPTER_POINT,
  type SearchAdapter,
  type SearchProducerAdapter,
} from './search-adapter';

const context: ToolContext = {
  configuredCredentials: [],
  userId: 'owner-a',
  chatId: 'chat-a',
  ownerDb: bindOwnerRunner(
    { runAs: () => Promise.reject(new Error('unused')) },
    'owner-a',
  ),
};

const budget: GrepBudget = {
  files: 1,
  entries: 2,
  bytes: 100,
  maxFileBytes: 100,
  deadlineMs: 1000,
  limit: 2,
  pageUnits: 1000,
  fixedReserve: 0,
};

const result = {
  outcome: 'complete' as const,
  passages: [{ locator: 'chat://a/1', content: 'needle', matches: [1] }],
};

/** What Drizzle throws when Postgres refuses or cancels a search query. */
function failedSearchQuery(
  sqlState: string,
  message: string,
  searchText = 'needle',
): DrizzleQueryError {
  return new DrizzleQueryError(
    "select websearch_to_tsquery('simple', $1)",
    [searchText],
    Object.assign(new Error(message), { code: sqlState }),
  );
}

function adapter(
  produce: SearchProducerAdapter['produce'],
): SearchProducerAdapter {
  return {
    source: 'producer',
    scheme: 'chat',
    modes: ['regex', 'literal'],
    refuse: () => undefined,
    project: (scope) => ({
      submitted: scope,
      prefix: scope,
      projectedPath: scope,
    }),
    produce,
  };
}

describe('producer segment execution', () => {
  it('resolves schemes case-insensitively and ignores schemes without producer adapters', () => {
    const producerAdapter = adapter(() => Promise.resolve(result));

    const walked: SearchAdapter = {
      source: 'walked',
      scheme: 'notes',
      modes: ['regex'],
      refuse: () => undefined,
      project: (scope) => ({
        submitted: scope,
        prefix: scope,
        projectedPath: scope,
      }),
      execute: () => Promise.resolve({ scopes: [] }),
    };

    const read = vi
      .spyOn(SEARCH_ADAPTER_POINT, 'read')
      .mockReturnValue([producerAdapter, walked]);

    try {
      expect(producerAdapterForScope('CHAT://chat-a')).toBe(producerAdapter);
      expect(producerAdapterForScope('chat-a')).toBeUndefined();
      expect(producerAdapterForScope('notes://guide')).toBeUndefined();
    } finally {
      read.mockRestore();
    }
  });

  it.each([
    [false, 'regex'],
    [true, 'literal'],
  ] as const)('passes the requested match mode (%s)', async (literal, mode) => {
    const produce = vi.fn().mockResolvedValue(result);
    const scopeAdapter = adapter(produce);
    const report = { scope: 'chat://a', outcome: 'complete' as const };
    const onResult = vi.fn();
    await runProducerSegment({
      segment: {
        adapter: scopeAdapter,
        scope: 'chat://a',
        index: 4,
        reportIndex: 2,
      },
      context,
      input: { patterns: ['needle'], literal },
      budget,
      deadlineAt: Date.now() + 1000,
      admission: {
        admit: () => true,
        allows: () => true,
        refused: 0,
        recordRefusals() {},
      },
      report,
      onResult,
    });
    expect(produce).toHaveBeenCalledWith(
      mode,
      expect.objectContaining({ scope: 'chat://a', index: 2 }),
    );
    expect(report).toEqual({
      scope: 'chat://a',
      outcome: 'complete',
      reason: undefined,
    });
    expect(onResult).toHaveBeenCalledWith(result);
  });

  it('turns producer exceptions into unavailable scope reports and does not call the result consumer', async () => {
    const produce = vi
      .fn()
      .mockRejectedValue(
        failedSearchQuery(
          '57014',
          'canceling statement due to statement timeout',
        ),
      );

    const report = { scope: 'chat://a', outcome: 'complete' as const };
    const onResult = vi.fn();
    await runProducerSegment({
      segment: {
        adapter: adapter(produce),
        scope: 'chat://a',
        index: 0,
        reportIndex: 0,
      },
      context,
      input: { patterns: ['needle'] },
      budget,
      deadlineAt: Date.now() + 1000,
      admission: {
        admit: () => true,
        allows: () => true,
        refused: 0,
        recordRefusals() {},
      },
      report,
      onResult,
    });

    expect(report).toEqual({
      scope: 'chat://a',
      outcome: 'unavailable',
      reason: 'timed_out',
    });
    expect(onResult).not.toHaveBeenCalled();
  });

  it('respects past and future deadlines around delayed producer results', async () => {
    vi.useFakeTimers();

    try {
      const onResult = vi.fn();

      const produce = vi.fn(() => {
        const deferred = Promise.withResolvers<typeof result>();

        setTimeout(() => deferred.resolve(result), 10);

        return deferred.promise;
      });

      const report = { scope: 'chat://a', outcome: 'complete' as const };

      const execution = runProducerSegment({
        segment: {
          adapter: adapter(produce),
          scope: 'chat://a',
          index: 0,
          reportIndex: 0,
        },
        context,
        input: { patterns: ['needle'] },
        budget,
        deadlineAt: Date.now() + 1000,
        admission: {
          admit: () => true,
          allows: () => true,
          refused: 0,
          recordRefusals() {},
        },
        report,
        onResult,
      });

      await vi.advanceTimersByTimeAsync(10);
      await execution;

      expect(report).toMatchObject({ outcome: 'complete' });
      expect(onResult).toHaveBeenCalledWith(result);
      expect(vi.getTimerCount()).toBe(0);

      const expiredResult = Promise.withResolvers<typeof result>();

      const expiredReport = {
        scope: 'chat://a',
        outcome: 'complete' as const,
      };

      const expiredConsumer = vi.fn();

      const expiredExecution = runProducerSegment({
        segment: {
          adapter: adapter(() => {
            setTimeout(() => expiredResult.resolve(result), 10);

            return expiredResult.promise;
          }),
          scope: 'chat://a',
          index: 0,
          reportIndex: 0,
        },
        context,
        input: { patterns: ['needle'] },
        budget,
        deadlineAt: Date.now() - 1,
        admission: {
          admit: () => true,
          allows: () => true,
          refused: 0,
          recordRefusals() {},
        },
        report: expiredReport,
        onResult: expiredConsumer,
      });

      await vi.advanceTimersByTimeAsync(10);
      await expiredExecution;

      expect(expiredReport).toMatchObject({
        outcome: 'stopped',
        reason: 'deadline',
      });
      expect(expiredConsumer).toHaveBeenCalledWith({
        outcome: 'stopped',
        reason: 'deadline',
        passages: [],
      });
    } finally {
      vi.useRealTimers();
    }
  });
  it('reports a deadline as a stopped result and classifies non-Error failures safely', async () => {
    const produce = vi.fn(() => new Promise<typeof result>(() => undefined));
    const report = { scope: 'chat://a', outcome: 'complete' as const };
    const onResult = vi.fn();
    await runProducerSegment({
      segment: {
        adapter: adapter(produce),
        scope: 'chat://a',
        index: 0,
        reportIndex: 0,
      },
      context,
      input: { patterns: ['needle'] },
      budget,
      deadlineAt: Date.now() - 1,
      admission: {
        admit: () => true,
        allows: () => true,
        refused: 0,
        recordRefusals() {},
      },
      report,
      onResult,
    });
    expect(report).toEqual({
      scope: 'chat://a',
      outcome: 'stopped',
      reason: 'deadline',
    });
    expect(onResult).toHaveBeenCalledWith({
      outcome: 'stopped',
      reason: 'deadline',
      passages: [],
    });
    expect(producerErrorReason('timeout')).toBe('producer_error');
    expect(producerErrorReason(new Error('request timeout'))).toBe('timed_out');
    expect(producerErrorReason(new Error('backend failure'))).toBe(
      'producer_error',
    );
  });

  it.each([
    [
      'a statement timeout',
      failedSearchQuery(
        '57014',
        'canceling statement due to statement timeout',
      ),
      'timed_out',
    ],
    [
      'another database error on a search for "timeout" and "abort"',
      failedSearchQuery(
        '53200',
        'out of memory',
        'abort after a statement timeout',
      ),
      'producer_error',
    ],
    [
      'an abort that carries a Node error code',
      Object.assign(new Error('The operation was stopped'), {
        name: 'AbortError',
        code: 'ABORT_ERR',
      }),
      'timed_out',
    ],
    [
      'a request timeout outside the database',
      new Error('request timeout'),
      'timed_out',
    ],
  ])('classifies %s', (_case, error, reason) => {
    expect(producerErrorReason(error)).toBe(reason);
  });
});
