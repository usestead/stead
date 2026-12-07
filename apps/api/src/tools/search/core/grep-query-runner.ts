import {
  GREP_LIMITS,
  type GrepPassage,
} from '@workspace/native-file-tools';

import { artifactMaxBytes } from '../../artifacts/spill';
import type { ToolContext, ToolResult } from '../../types';
import { UNTRUSTED_HISTORY_NOTICE } from '../untrusted-history-notice';
import { createGrepReadAdmission } from './grep-admission';
import { addGrepPassages, budgetAfter, createPageState } from './grep-page';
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

type QueryScopeReport = {
  readonly scope: string;
  outcome: SearchProducerResult['outcome'];
  reason?: string;
};

type RankedPassage = {
  passage: GrepPassage;
  score: number;
  scope: number;
  rank: number;
};

export async function runQuerySearch(
  context: ToolContext,
  input: GrepArguments,
  submitted: ReadonlyArray<string>,
  deadlineAt: number,
): Promise<ToolResult> {
  const admission = createGrepReadAdmission(context);
  const reports = submitted.map(
    (scope): QueryScopeReport => ({
      scope,
      outcome: 'unavailable',
      reason: 'unsupported_mode',
    }),
  );

  try {
    const results = await Promise.all(
      submitted.map((scope, index) =>
        runQueryScope(context, input, scope, index, deadlineAt, admission, reports),
      ),
    );
    const passages = mergeQueryPassages(results, admission);
    const state = createPageState({
      maxBytes: artifactMaxBytes(context),
      mayCarryKnowledge: false,
    });

    addGrepPassages(state.artifact, passages);
    if (passages.length > 0) state.progressed = true;

    const result = await finishGrepCall(
      state,
      context,
      input.limit ?? GREP_LIMITS.filesPerPage,
      { patterns: [], objective: input.query, toolName: 'search' },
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
  } finally {
    admission.recordRefusals();
  }
}

async function runQueryScope(
  context: ToolContext,
  input: GrepArguments,
  scope: string,
  index: number,
  deadlineAt: number,
  admission: ReturnType<typeof createGrepReadAdmission>,
  reports: Array<QueryScopeReport>,
): Promise<SearchProducerResult | undefined> {
  const adapter = producerAdapter(scope);

  if (adapter === undefined) {
    reports[index] = { scope, outcome: 'unavailable', reason: 'unsupported_mode' };

    return undefined;
  }

  const remaining = budgetAfter(
    grepBudget(context),
    { files: 0, entries: 0, bytes: 0 },
    deadlineAt,
  );
  const call: SearchAdapterCall = {
    context,
    scope,
    index,
    args: {
      patterns: input.patterns ?? [],
      literal: false,
      ignoreCase: false,
      query: input.query,
    },
    budget: remaining,
    deadlineAt,
    admission,
  };

  try {
    return await settleProducer(adapter, call, deadlineAt, reports, index);
  } catch (error) {
    reports[index] = {
      scope,
      outcome: 'unavailable',
      reason: error instanceof Error ? error.name || 'producer_error' : 'producer_error',
    };

    return undefined;
  }
}

function producerAdapter(scope: string): SearchProducerAdapter | undefined {
  const schemeEnd = scope.indexOf('://');
  const scheme = schemeEnd < 0 ? '' : scope.slice(0, schemeEnd).toLowerCase();
  const adapter = SEARCH_ADAPTER_POINT.read().find(
    (candidate) => candidate.scheme === scheme,
  );

  return adapter?.source === 'producer' ? adapter : undefined;
}

async function settleProducer(
  adapter: SearchProducerAdapter,
  call: SearchAdapterCall,
  deadlineAt: number,
  reports: Array<QueryScopeReport>,
  index: number,
): Promise<SearchProducerResult | undefined> {
  const timeoutMs = Math.max(0, deadlineAt - Date.now());
  const deadline = Promise.withResolvers<never>();
  const timer = setTimeout(() => deadline.reject(new Error('deadline')), timeoutMs);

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
    const reason = error instanceof Error && error.message === 'deadline'
      ? 'deadline'
      : error instanceof Error
        ? error.name || 'producer_error'
        : 'producer_error';
    reports[index] = { scope: call.scope, outcome: 'unavailable', reason };

    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

function mergeQueryPassages(
  results: ReadonlyArray<SearchProducerResult | undefined>,
  admission: ReturnType<typeof createGrepReadAdmission>,
): Array<GrepPassage> {
  const ranked = new Map<string, RankedPassage>();
  const admitted = new Set<string>();

  for (const [scope, result] of results.entries()) {
    if (result === undefined) continue;

    for (const [rank, passage] of result.passages.entries()) {
      const key = passage.item?.locator ?? passage.locator;

      if (!isAdmitted(key, admitted, admission)) continue;

      const score = 1 / (60 + rank + 1);
      addRankedPassage(ranked, key, passage, score, scope, rank);
    }
  }

  return [...ranked.values()]
    .sort(
      (left, right) =>
        right.score - left.score ||
        left.scope - right.scope ||
        left.rank - right.rank,
    )
    .map(({ passage }) => passage);
}

function isAdmitted(
  key: string,
  admitted: Set<string>,
  admission: ReturnType<typeof createGrepReadAdmission>,
): boolean {
  if (admitted.has(key)) return true;

  admitted.add(key);

  return admission.admit(key);
}

function addRankedPassage(
  ranked: Map<string, RankedPassage>,
  key: string,
  passage: GrepPassage,
  score: number,
  scope: number,
  rank: number,
): void {
  const found = ranked.get(key);

  if (found !== undefined) {
    found.score += score;
    return;
  }

  ranked.set(key, { passage, score, scope, rank });
}
