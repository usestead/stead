import type { GrepBudget } from '@workspace/native-file-tools';
import { DrizzleQueryError } from 'drizzle-orm';

import { pgErrorCode } from '../../../db/pg-error';
import type { ToolContext } from '../../types';
import type { GrepReadAdmission } from './grep-admission';
import {
  SEARCH_ADAPTER_POINT,
  type SearchAdapterCall,
  type SearchProducerAdapter,
  type SearchProducerResult,
} from './search-adapter';
import type { GrepArguments } from './grep-runner';
import { searchArgumentsOf } from './grep-runner-input';

export type SearchScopeReport = {
  readonly scope: string;
  outcome:
    | 'complete'
    | 'indexed'
    | 'stopped'
    | 'full'
    | 'degraded'
    | 'unavailable';
  reason?: string;
};

export type ProducerScope = {
  adapter: SearchProducerAdapter;
  scope: string;
  index: number;
  reportIndex: number;
};

export function producerAdapterForScope(
  scope: string,
): SearchProducerAdapter | undefined {
  const schemeEnd = scope.indexOf('://');
  const scheme = schemeEnd < 0 ? '' : scope.slice(0, schemeEnd).toLowerCase();

  const adapter = SEARCH_ADAPTER_POINT.read().find(
    (candidate) => candidate.scheme === scheme,
  );

  return adapter?.source === 'producer' ? adapter : undefined;
}

export type RunProducerSegmentRequest = {
  readonly segment: ProducerScope;
  readonly context: ToolContext;
  readonly input: GrepArguments;
  readonly budget: GrepBudget;
  readonly deadlineAt: number;
  readonly admission: GrepReadAdmission;
  readonly report: SearchScopeReport | undefined;
  readonly onResult: (result: SearchProducerResult) => void;
};

export async function runProducerSegment({
  segment,
  context,
  input,
  budget,
  deadlineAt,
  admission,
  report,
  onResult,
}: RunProducerSegmentRequest): Promise<void> {
  const call: SearchAdapterCall = {
    context,
    scope: segment.scope,
    index: segment.reportIndex,
    args: searchArgumentsOf(input),
    budget,
    deadlineAt,
    admission,
  };

  try {
    const result = await produceBeforeDeadline(
      segment.adapter,
      input.literal === true ? 'literal' : 'regex',
      call,
      deadlineAt,
    );

    if (report !== undefined) {
      report.outcome = result.outcome;
      report.reason = result.reason;
    }

    onResult(result);
  } catch (error) {
    if (report !== undefined) {
      report.outcome = 'unavailable';
      report.reason = producerErrorReason(error);
    }
  }
}

export function producerErrorReason(
  error: unknown,
): 'timed_out' | 'producer_error' {
  if (!(error instanceof Error)) return 'producer_error';

  // Drizzle's message is the SQL and its parameters, so it holds the search
  // text. Only the SQLSTATE says what failed; 57014 is a cancelled query.
  if (error instanceof DrizzleQueryError)
    return pgErrorCode(error) === '57014' ? 'timed_out' : 'producer_error';

  return /abort|timeout|statement timeout/iu.test(
    `${error.name} ${error.message}`,
  )
    ? 'timed_out'
    : 'producer_error';
}

async function produceBeforeDeadline(
  adapter: SearchProducerAdapter,
  mode: 'literal' | 'regex',
  call: SearchAdapterCall,
  deadlineAt: number,
): Promise<SearchProducerResult> {
  const timeout = Promise.withResolvers<SearchProducerResult>();

  const timer = setTimeout(
    () =>
      timeout.resolve({
        outcome: 'stopped',
        reason: 'deadline',
        passages: [],
      }),
    Math.max(0, deadlineAt - Date.now()),
  );

  try {
    return await Promise.race([adapter.produce(mode, call), timeout.promise]);
  } finally {
    clearTimeout(timer);
  }
}
