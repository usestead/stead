import type { GrepBudget } from '@workspace/native-file-tools';

import type { ToolContext } from '../../types';
import type { GrepReadAdmission } from './grep-admission';
import { isMachineGrepScope } from './grep-machine';
import { grepBudget, searchArgumentsOf } from './grep-runner-input';
import { machineBackendUnavailable, resolveScopes } from './grep-scopes';
import type { ResolvedScopes } from './grep-scope-shape';
import {
  SEARCH_ADAPTER_POINT,
  type SearchAdapterCall,
  type SearchProducerAdapter,
  type SearchProducerResult,
} from './search-adapter';
import { unavailableSearchReason, type GrepToolError } from './grep-results';
import type { GrepArguments } from './grep-runner';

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

type SearchResolvedScopes = {
  scopes: Array<ResolvedScopes['scopes'][number]>;
  machines: Array<NonNullable<ResolvedScopes['machines']>[number]>;
};

export type ProducerScope = {
  adapter: SearchProducerAdapter;
  scope: string;
  index: number;
  reportIndex: number;
};

export type SearchScopeResolution = {
  resolved: SearchResolvedScopes;
  scopeForSegment: Map<number, number>;
  producerScopes: Array<ProducerScope>;
};

type ResolveSearchScopesRequest = {
  context: ToolContext;
  input: GrepArguments;
  submitted: ReadonlyArray<string>;
  reports: Array<SearchScopeReport>;
  admission: GrepReadAdmission;
  deadlineAt: number;
};

export async function resolveSearchScopes({
  context,
  input,
  submitted,
  reports,
  admission,
  deadlineAt,
}: ResolveSearchScopesRequest): Promise<SearchScopeResolution | GrepToolError> {
  const producerScopes: Array<ProducerScope> = [];
  const resolved: SearchResolvedScopes = { scopes: [], machines: [] };
  const scopeForSegment = new Map<number, number>();
  const budget = grepBudget(context);
  let nextSegmentIndex = 0;

  for (const [index, scope] of submitted.entries()) {
    const next = await resolveSubmittedScope({
      context,
      input,
      scope,
      index,
      reports,
      admission,
      deadlineAt,
      budget,
      nextSegmentIndex,
      producerScopes,
      resolved,
      scopeForSegment,
    });

    if ('error' in next) return next.error;
    nextSegmentIndex = next.nextSegmentIndex;
  }

  return { resolved, scopeForSegment, producerScopes };
}

type ResolveSubmittedScopeRequest = {
  readonly context: ToolContext;
  readonly input: GrepArguments;
  readonly scope: string;
  readonly index: number;
  readonly reports: Array<SearchScopeReport>;
  readonly admission: GrepReadAdmission;
  readonly deadlineAt: number;
  readonly budget: GrepBudget;
  readonly nextSegmentIndex: number;
  readonly producerScopes: Array<ProducerScope>;
  readonly resolved: SearchResolvedScopes;
  readonly scopeForSegment: Map<number, number>;
};

type SubmittedScopeResult =
  | { readonly nextSegmentIndex: number }
  | { readonly error: GrepToolError };

async function resolveSubmittedScope(
  request: ResolveSubmittedScopeRequest,
): Promise<SubmittedScopeResult> {
  const adapter = producerAdapter(request.scope);

  if (adapter === undefined) return resolveWalkedScopeSegment(request);

  return {
    nextSegmentIndex: registerProducerScope({
      adapter,
      scope: request.scope,
      index: request.index,
      nextSegmentIndex: request.nextSegmentIndex,
      producerScopes: request.producerScopes,
      scopeForSegment: request.scopeForSegment,
    }),
  };
}

async function resolveWalkedScopeSegment(
  request: ResolveSubmittedScopeRequest,
): Promise<SubmittedScopeResult> {
  const outcome = await resolveWalkedScope({
    context: request.context,
    input: request.input,
    scope: request.scope,
    admission: request.admission,
    deadlineAt: request.deadlineAt,
    budget: request.budget,
  });

  if ('result' in outcome) {
    const failure = reportScopeFailure({
      context: request.context,
      scope: request.scope,
      index: request.index,
      outcome,
      reports: request.reports,
    });

    return failure === undefined
      ? { nextSegmentIndex: request.nextSegmentIndex }
      : { error: failure };
  }

  return {
    nextSegmentIndex: appendResolvedSegments({
      outcome,
      scopeIndex: request.index,
      nextSegmentIndex: request.nextSegmentIndex,
      resolved: request.resolved,
      scopeForSegment: request.scopeForSegment,
    }),
  };
}

type RegisterProducerScopeRequest = {
  readonly adapter: SearchProducerAdapter;
  readonly scope: string;
  readonly index: number;
  readonly nextSegmentIndex: number;
  readonly producerScopes: Array<ProducerScope>;
  readonly scopeForSegment: Map<number, number>;
};

function registerProducerScope({
  adapter,
  scope,
  index,
  nextSegmentIndex,
  producerScopes,
  scopeForSegment,
}: RegisterProducerScopeRequest): number {
  scopeForSegment.set(nextSegmentIndex, index);
  producerScopes.push({
    adapter,
    scope,
    index: nextSegmentIndex,
    reportIndex: index,
  });

  return nextSegmentIndex + 1;
}

type ReportScopeFailureRequest = {
  readonly context: ToolContext;
  readonly scope: string;
  readonly index: number;
  readonly outcome: { readonly result: GrepToolError };
  readonly reports: Array<SearchScopeReport>;
};

function reportScopeFailure({
  context,
  scope,
  index,
  outcome,
  reports,
}: ReportScopeFailureRequest): GrepToolError | undefined {
  const reason = machineBackendUnavailable(context, scope)
    ? 'machine_unavailable'
    : unavailableSearchReason(outcome.result);

  if (reason === undefined) return outcome.result;

  reports[index] = { scope, outcome: 'unavailable', reason };

  return undefined;
}

function producerAdapter(scope: string): SearchProducerAdapter | undefined {
  const schemeEnd = scope.indexOf('://');
  const scheme = schemeEnd < 0 ? '' : scope.slice(0, schemeEnd).toLowerCase();

  const adapter = SEARCH_ADAPTER_POINT.read().find(
    (candidate) => candidate.scheme === scheme,
  );

  return adapter?.source === 'producer' ? adapter : undefined;
}

type WalkedScopeRequest = {
  readonly context: ToolContext;
  readonly input: GrepArguments;
  readonly scope: string;
  readonly admission: GrepReadAdmission;
  readonly deadlineAt: number;
  readonly budget: GrepBudget;
};

async function resolveWalkedScope({
  context,
  input,
  scope,
  admission,
  deadlineAt,
  budget,
}: WalkedScopeRequest): Promise<
  ResolvedScopes | { readonly result: GrepToolError }
> {
  return resolveScopes(context, [scope], admission, {
    deadlineAt,
    args: searchArgumentsOf(input),
    budget,
  });
}

type AppendResolvedSegmentsRequest = {
  readonly outcome: ResolvedScopes;
  readonly scopeIndex: number;
  readonly nextSegmentIndex: number;
  readonly resolved: SearchResolvedScopes;
  readonly scopeForSegment: Map<number, number>;
};

function appendResolvedSegments({
  outcome,
  scopeIndex,
  nextSegmentIndex,
  resolved,
  scopeForSegment,
}: AppendResolvedSegmentsRequest): number {
  const expansion = [...outcome.scopes, ...(outcome.machines ?? [])].sort(
    (left, right) => left.index - right.index,
  );

  for (const item of expansion) {
    scopeForSegment.set(nextSegmentIndex, scopeIndex);

    if (isMachineGrepScope(item))
      resolved.machines.push({ ...item, index: nextSegmentIndex });
    else resolved.scopes.push({ ...item, index: nextSegmentIndex });

    nextSegmentIndex++;
  }

  return nextSegmentIndex;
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
      report.reason = error instanceof Error ? error.name : 'producer_error';
    }
  }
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
