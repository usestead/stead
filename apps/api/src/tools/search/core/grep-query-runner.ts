import {
  GREP_LIMITS,
  measureGrepRendering,
  measureSearchRendering,
  type GrepPassage,
} from '@workspace/native-file-tools';

import { artifactMaxBytes } from '../../artifacts/spill';
import type { ToolContext, ToolResult } from '../../types';
import { UNTRUSTED_HISTORY_NOTICE } from '../untrusted-history-notice';
import {
  createGrepReadAdmission,
  type GrepReadAdmission,
} from './grep-admission';
import {
  addGrepPassages,
  budgetAfter,
  createPageState,
  pageResult,
  type PageState,
} from './grep-page';
import { groupGrepResults } from './grep-results';
import { finishGrepCall } from './grep-artifact';
import { grepBudget } from './grep-runner-input';
import {
  SEARCH_ADAPTER_POINT,
  type SearchAdapterCall,
  type SearchProducerAdapter,
  type SearchProducerResult,
} from './search-adapter';
import type { GrepArguments } from './grep-runner';
import { producerErrorReason } from './grep-producer-segment';

type QueryScopeReport = {
  readonly scope: string;
  outcome: SearchProducerResult['outcome'];
  reason?: string;
};

type RankedPassage = {
  passages: Array<GrepPassage>;
  passageLocators: Set<string>;
  score: number;
  scope: number;
  rank: number;
};

type QuerySearchRequest = {
  readonly context: ToolContext;
  readonly input: GrepArguments;
  readonly submitted: ReadonlyArray<string>;
  readonly deadlineAt: number;
};

export async function runQuerySearch({
  context,
  input,
  submitted,
  deadlineAt,
}: QuerySearchRequest): Promise<ToolResult> {
  const admission = createGrepReadAdmission(context);

  const reports = submitted.map((scope): QueryScopeReport => ({
    scope,
    outcome: 'unavailable',
    reason: 'unsupported_mode',
  }));

  try {
    const results = await Promise.all(
      submitted.map((scope, index) =>
        runQueryScope({
          context,
          input,
          scope,
          index,
          deadlineAt,
          admission,
          reports,
        }),
      ),
    );

    return await finishQuerySearch({
      context,
      input,
      passages: mergeQueryPassages(results, admission),
      reports,
    });
  } finally {
    admission.recordRefusals();
  }
}

type QuerySearchFinishRequest = {
  readonly context: ToolContext;
  readonly input: GrepArguments;
  readonly passages: ReadonlyArray<GrepPassage>;
  readonly reports: ReadonlyArray<QueryScopeReport>;
};

async function finishQuerySearch({
  context,
  input,
  passages,
  reports,
}: QuerySearchFinishRequest): Promise<ToolResult> {
  const state = createQueryPageState(context, passages);

  const inlineMeasure = (page: ToolResult): number =>
    measureQueryInline(page, reports, passages.length === 0);

  const page = pageResult(state);

  const inlineReserve = Math.max(
    0,
    inlineMeasure(page) - measureGrepRendering(page),
  );

  const result = await finishGrepCall(
    state,
    context,
    input.limit ?? GREP_LIMITS.filesPerPage,
    {
      patterns: [],
      objective: input.query,
      toolName: 'search',
      inlineReserve,
      inlineMeasure,
    },
  );

  const grouped = groupGrepResults(result);

  if (grouped.status !== 'success') return grouped;

  const { complete: _complete, ...queryResult } = grouped;

  return {
    ...queryResult,
    scopes: reports,
    ...(grouped.results.some((item) => item.kind === 'chat') && {
      untrustedHistoryNotice: UNTRUSTED_HISTORY_NOTICE,
    }),
    ...(passages.length === 0 && { emptyQuery: true }),
  };
}

function measureQueryInline(
  page: ToolResult,
  reports: ReadonlyArray<QueryScopeReport>,
  emptyQuery: boolean,
): number {
  const grouped = groupGrepResults(page);

  if (grouped.status !== 'success') return GREP_LIMITS.pageCodeUnits + 1;

  return measureSearchRendering({
    ...grouped,
    scopes: reports,
    ...(grouped.results.some((item) => item.kind === 'chat') && {
      untrustedHistoryNotice: UNTRUSTED_HISTORY_NOTICE,
    }),
    ...(emptyQuery && { emptyQuery: true }),
  });
}

function createQueryPageState(
  context: ToolContext,
  passages: ReadonlyArray<GrepPassage>,
): PageState {
  const state = createPageState({
    maxBytes: artifactMaxBytes(context),
    mayCarryKnowledge: false,
  });

  addGrepPassages(state.artifact, passages);

  if (passages.length > 0) state.progressed = true;

  return state;
}

type QueryScopeRequest = {
  readonly context: ToolContext;
  readonly input: GrepArguments;
  readonly scope: string;
  readonly index: number;
  readonly deadlineAt: number;
  readonly admission: GrepReadAdmission;
  readonly reports: Array<QueryScopeReport>;
};

async function runQueryScope({
  context,
  input,
  scope,
  index,
  deadlineAt,
  admission,
  reports,
}: QueryScopeRequest): Promise<SearchProducerResult | undefined> {
  const adapter = producerAdapter(scope);

  if (adapter === undefined) {
    reports[index] = {
      scope,
      outcome: 'unavailable',
      reason: 'unsupported_mode',
    };

    return undefined;
  }

  const call = createQueryAdapterCall({
    context,
    input,
    scope,
    index,
    deadlineAt,
    admission,
  });

  try {
    return await settleProducer({ adapter, call, deadlineAt, reports, index });
  } catch (error) {
    reports[index] = {
      scope,
      outcome: 'unavailable',
      reason: producerErrorReason(error),
    };

    return undefined;
  }
}

type QueryAdapterCallRequest = {
  readonly context: ToolContext;
  readonly input: GrepArguments;
  readonly scope: string;
  readonly index: number;
  readonly deadlineAt: number;
  readonly admission: GrepReadAdmission;
};

function createQueryAdapterCall({
  context,
  input,
  scope,
  index,
  deadlineAt,
  admission,
}: QueryAdapterCallRequest): SearchAdapterCall {
  return {
    context,
    scope,
    index,
    args: {
      patterns: input.patterns ?? [],
      literal: false,
      ignoreCase: false,
      query: input.query,
    },
    budget: budgetAfter(
      grepBudget(context),
      { files: 0, entries: 0, bytes: 0 },
      deadlineAt,
    ),
    deadlineAt,
    admission,
  };
}

function producerAdapter(scope: string): SearchProducerAdapter | undefined {
  const schemeEnd = scope.indexOf('://');
  const scheme = schemeEnd < 0 ? '' : scope.slice(0, schemeEnd).toLowerCase();

  const adapter = SEARCH_ADAPTER_POINT.read().find(
    (candidate) => candidate.scheme === scheme,
  );

  return adapter?.source === 'producer' ? adapter : undefined;
}

type SettleProducerRequest = {
  readonly adapter: SearchProducerAdapter;
  readonly call: SearchAdapterCall;
  readonly deadlineAt: number;
  readonly reports: Array<QueryScopeReport>;
  readonly index: number;
};

async function settleProducer({
  adapter,
  call,
  deadlineAt,
  reports,
  index,
}: SettleProducerRequest): Promise<SearchProducerResult | undefined> {
  const timeoutMs = Math.max(0, deadlineAt - Date.now());
  const deadline = Promise.withResolvers<never>();

  const timer = setTimeout(
    () => deadline.reject(new Error('deadline')),
    timeoutMs,
  );

  try {
    const result = await Promise.race([
      adapter.produce('query', call),
      deadline.promise,
    ]);

    reports[index] = {
      scope: call.scope,
      outcome: result.outcome,
      ...(result.reason !== undefined && { reason: result.reason }),
    };

    return result;
  } catch (error) {
    const reason =
      error instanceof Error && error.message === 'deadline'
        ? 'deadline'
        : producerErrorReason(error);

    reports[index] = { scope: call.scope, outcome: 'unavailable', reason };

    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

function mergeQueryPassages(
  results: ReadonlyArray<SearchProducerResult | undefined>,
  admission: GrepReadAdmission,
): Array<GrepPassage> {
  const ranked = new Map<string, RankedPassage>();
  const admitted = new Set<string>();

  for (const [scope, result] of results.entries()) {
    if (result === undefined) continue;

    for (const [rank, passage] of result.passages.entries()) {
      const key = passage.item?.locator ?? passage.locator;

      if (!isAdmitted(key, admitted, admission)) continue;

      addRankedPassage({
        ranked,
        key,
        passage,
        score: 1 / (60 + rank + 1),
        scope,
        rank,
      });
    }
  }

  return [...ranked.values()]
    .sort(
      (left, right) =>
        right.score - left.score ||
        left.scope - right.scope ||
        left.rank - right.rank,
    )
    .flatMap(({ passages }) => passages);
}

function isAdmitted(
  key: string,
  admitted: Set<string>,
  admission: GrepReadAdmission,
): boolean {
  if (admitted.has(key)) return true;

  admitted.add(key);

  return admission.admit(key);
}

type AddRankedPassageRequest = {
  readonly ranked: Map<string, RankedPassage>;
  readonly key: string;
  readonly passage: GrepPassage;
  readonly score: number;
  readonly scope: number;
  readonly rank: number;
};

function addRankedPassage({
  ranked,
  key,
  passage,
  score,
  scope,
  rank,
}: AddRankedPassageRequest): void {
  const found = ranked.get(key);

  if (found !== undefined) {
    found.score += score;

    if (!found.passageLocators.has(passage.locator)) {
      found.passageLocators.add(passage.locator);
      found.passages.push(passage);
    }

    return;
  }

  ranked.set(key, {
    passages: [passage],
    passageLocators: new Set([passage.locator]),
    score,
    scope,
    rank,
  });
}
