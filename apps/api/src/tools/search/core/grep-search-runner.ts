import {
  GREP_LIMITS,
  measureGrepRendering,
  measureSearchRendering,
  type CompiledGrepPatterns,
  type GrepBudget,
  type GrepScope,
  type GrepWarningKind,
} from '@workspace/native-file-tools';

import { NO_CURRENT_MACHINE_MESSAGE } from '../../../machines/workspace-path';
import { artifactMaxBytes } from '../../artifacts/spill';
import {
  createGrepReadAdmission,
  type GrepReadAdmission,
} from './grep-admission';
import { type MachineGrepScope, isMachineGrepScope } from './grep-machine';
import { finishGrepCall } from './grep-artifact';
import {
  addGrepPassages,
  addWarning,
  budgetAfter,
  createPageState,
  pageResult,
  type PageState,
} from './grep-page';
import {
  grepScopeStrings,
  machineBackendUnavailable,
  resolveScopes,
} from './grep-scopes';
import { type ResolvedScopes } from './grep-scope-shape';
import {
  groupGrepResults,
  type GrepToolError,
  unavailableSearchReason,
} from './grep-results';
import { type ToolContext, type ToolResult } from '../../types';
import {
  compileSubmittedPatterns,
  grepWalkMs,
  scopesRequiredResult,
  searchArgumentsOf,
} from './grep-runner-input';
import { runQuerySearch } from './grep-query-runner';
import {
  producerAdapterForScope,
  runProducerSegment,
  type SearchScopeReport,
} from './grep-producer-segment';
import {
  type SearchProducerAdapter,
  type SearchProducerResult,
} from './search-adapter';
import { UNTRUSTED_HISTORY_NOTICE } from '../untrusted-history-notice';
import {
  type GrepArguments,
  grepSearchBudget,
  walkSearchSegments,
} from './grep-runner';
import { grepProtector } from './grep-rerank';

type SearchResolvedScopes = ResolvedScopes;

export async function executeSearch(
  context: ToolContext,
  input: GrepArguments,
): Promise<ToolResult> {
  const deadlineAt = Date.now() + grepWalkMs(context);

  context.abortSignal?.throwIfAborted();
  const submitted = grepScopeStrings(input, context.workspaceRoot?.current());

  if (submitted === undefined) return scopesRequiredResult(context, 'search');

  if (input.query !== undefined)
    return runQuerySearch({ context, input, submitted, deadlineAt });

  const patterns = compileSubmittedPatterns(input);

  if ('status' in patterns) return patterns;

  return runSearch({ context, input, submitted, patterns, deadlineAt });
}

type SearchExecutionRequest = {
  context: ToolContext;
  input: GrepArguments;
  submitted: ReadonlyArray<string>;
  patterns: CompiledGrepPatterns;
  deadlineAt: number;
};

type SearchScopeState = {
  readonly reports: Array<SearchScopeReport>;
  readonly state: PageState;
  readonly admission: GrepReadAdmission;
  readonly budget: GrepBudget;
  nextSegmentIndex: number;
};

async function runSearch({
  context,
  input,
  submitted,
  patterns,
  deadlineAt,
}: SearchExecutionRequest): Promise<ToolResult> {
  const admission = createGrepReadAdmission(context);

  const reports = submitted.map((scope): SearchScopeReport => ({
    scope,
    outcome: 'complete',
  }));

  const state = createSearchPageState(context, submitted);

  const searchState: SearchScopeState = {
    reports,
    state,
    admission,
    budget: grepSearchBudget(context),
    nextSegmentIndex: 0,
  };

  try {
    const failure = await walkSearchScopes({
      context,
      input,
      submitted,
      patterns,
      deadlineAt,
      searchState,
    });

    return failure ?? (await finishSearchCall(context, state, reports, input));
  } finally {
    admission.recordRefusals();
  }
}

async function finishSearchCall(
  context: ToolContext,
  state: PageState,
  reports: ReadonlyArray<SearchScopeReport>,
  input: GrepArguments,
): Promise<ToolResult> {
  const protectedReports = await protectReports(context, reports);

  const inlineMeasure = searchInlineMeasure(protectedReports);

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
      patterns: input.patterns,
      objective: input.objective,
      toolName: 'search',
      inlineReserve,
      inlineMeasure,
    },
  );

  return finishSearch(
    result,
    protectedReports,
    state.artifact.blocks.map(({ newRun }) => newRun),
  );
}

/** Measure a page as the rendered search text, with its final scope notices. */
function searchInlineMeasure(
  reports: ReadonlyArray<SearchScopeReport>,
): (page: ToolResult) => number {
  return (page) => {
    const grouped = groupGrepResults(page);

    if (grouped.status !== 'success') return GREP_LIMITS.pageCodeUnits + 1;

    return measureSearchRendering({
      ...grouped,
      scopes: reports,
      ...(grouped.results.some((item) => item.kind === 'chat') && {
        untrustedHistoryNotice: UNTRUSTED_HISTORY_NOTICE,
      }),
    });
  };
}

/** Apply the presentation protector to each report's spelling and reason. */
async function protectReports(
  context: ToolContext,
  reports: ReadonlyArray<SearchScopeReport>,
): Promise<ReadonlyArray<SearchScopeReport>> {
  const protector = await grepProtector(context);

  if (protector === undefined) return reports;

  return reports.map((report) => ({
    ...report,
    scope: protector(report.scope),
    ...(report.reason !== undefined && { reason: protector(report.reason) }),
  }));
}

type ScopeWalkRequest = SearchExecutionRequest & {
  readonly searchState: SearchScopeState;
};

async function walkSearchScopes(
  request: ScopeWalkRequest,
): Promise<ToolResult | undefined> {
  for (const [index, scope] of request.submitted.entries()) {
    const failure = await walkSearchScope(request, index, scope);

    if (failure !== undefined) return failure;

    if (!request.searchState.state.complete) break;
  }

  return undefined;
}

async function walkSearchScope(
  request: ScopeWalkRequest,
  index: number,
  scope: string,
): Promise<ToolResult | undefined> {
  if (!prepareSearchScope(request, index)) return undefined;

  const adapter = producerAdapterForScope(scope);

  if (adapter === undefined) {
    const failure = await walkResolvedSubmittedScope(request, index, scope);

    if (failure !== undefined) return failure;
  } else {
    await walkProducerScope(request, index, scope, adapter);
  }

  if (!request.searchState.state.complete) {
    reportStoppedSearchScope(request, index, scope);
  }

  return undefined;
}

async function walkResolvedSubmittedScope(
  request: ScopeWalkRequest,
  index: number,
  scope: string,
): Promise<ToolResult | undefined> {
  const outcome = await resolveScopes(
    request.context,
    [scope],
    request.searchState.admission,
    {
      deadlineAt: request.deadlineAt,
      args: searchArgumentsOf(request.input),
      budget: request.searchState.budget,
    },
  );

  if ('result' in outcome)
    return reportResolutionFailure(request, index, scope, outcome.result);

  if (outcome.scopeFailure !== undefined) {
    const failure = reportResolutionFailure(
      request,
      index,
      scope,
      outcome.scopeFailure,
    );

    if (failure !== undefined) return failure;
  }

  return walkResolvedScope(request, index, outcome);
}

async function walkProducerScope(
  request: ScopeWalkRequest,
  index: number,
  scope: string,
  adapter: SearchProducerAdapter,
): Promise<void> {
  const { state, budget, admission } = request.searchState;
  const remaining = budgetAfter(budget, state.consumed, request.deadlineAt);

  await runProducerSegment({
    segment: {
      adapter,
      scope,
      index: request.searchState.nextSegmentIndex++,
      reportIndex: index,
    },
    context: request.context,
    input: request.input,
    budget: remaining,
    deadlineAt: request.deadlineAt,
    admission,
    report: request.searchState.reports[index],
    onResult: (result: SearchProducerResult) => {
      state.consumed.bytes += result.bytesRead ?? 0;

      if (result.passages.length > 0) state.progressed = true;

      if (!addGrepPassages(state.artifact, result.passages)) {
        state.complete = false;
        addWarning(state, 'artifact_bound');
      }

      if (result.reason === 'deadline' || result.reason === 'byte_bound') {
        state.complete = false;
        addWarning(state, result.reason);
      }
    },
  });
}

function reportStoppedSearchScope(
  request: ScopeWalkRequest,
  index: number,
  scope: string,
): void {
  const { reports, state } = request.searchState;
  const reason = searchStopReason(state);
  const report = reports[index];

  if (report?.outcome !== 'unavailable')
    reports[index] = { scope, outcome: 'stopped', reason };

  markUnreachedScopes(reports, index + 1, reason);
}

function prepareSearchScope(request: ScopeWalkRequest, index: number): boolean {
  const { state, budget } = request.searchState;
  const { reports } = request.searchState;

  if (!state.complete) {
    markUnreachedScopes(reports, index, searchStopReason(state));

    return false;
  }

  const remaining = budgetAfter(budget, state.consumed, request.deadlineAt);

  if (remaining.deadlineMs <= 0) {
    state.complete = false;
    addWarning(state, 'deadline');
    markUnreachedScopes(reports, index, 'deadline');

    return false;
  }

  const exhausted = exhaustedBudgetReason(remaining);

  if (exhausted === undefined) return true;

  state.complete = false;
  addWarning(state, exhausted);
  markUnreachedScopes(reports, index, exhausted);

  return false;
}

async function walkResolvedScope(
  request: ScopeWalkRequest,
  index: number,
  outcome: SearchResolvedScopes,
): Promise<ToolResult | undefined> {
  const scopes: Array<GrepScope> = [];
  const machines: Array<MachineGrepScope> = [];
  const resolved = { scopes, machines };

  const scopeForSegment = new Map<number, number>();

  const expansion = [...outcome.scopes, ...(outcome.machines ?? [])].sort(
    (left, right) => left.index - right.index,
  );

  for (const item of expansion) {
    const segmentIndex = request.searchState.nextSegmentIndex++;
    scopeForSegment.set(segmentIndex, index);

    if (isMachineGrepScope(item))
      resolved.machines.push({ ...item, index: segmentIndex });
    else resolved.scopes.push({ ...item, index: segmentIndex });
  }

  return walkSearchSegments(
    {
      context: request.context,
      input: request.input,
      patterns: request.patterns,
      admission: request.searchState.admission,
      resolved,
      deadlineAt: request.deadlineAt,
      scopeReports: request.searchState.reports,
      scopeForSegment,
    },
    request.searchState.state,
  );
}

function reportResolutionFailure(
  request: ScopeWalkRequest,
  index: number,
  scope: string,
  result: GrepToolError,
): ToolResult | undefined {
  const missingBackend =
    result.type === 'invalid_path' &&
    (result.message === 'Machine locators are not available on this process.' ||
      result.message === NO_CURRENT_MACHINE_MESSAGE) &&
    machineBackendUnavailable(request.context, scope);

  const reason = missingBackend
    ? 'machine_unavailable'
    : unavailableSearchReason(result);

  if (reason === undefined) return result;

  request.searchState.reports[index] = {
    scope,
    outcome: 'unavailable',
    reason,
  };

  return undefined;
}

function markUnreachedScopes(
  reports: Array<SearchScopeReport>,
  start: number,
  reason: string,
): void {
  for (let index = start; index < reports.length; index += 1) {
    reports[index] = { ...reports[index], outcome: 'stopped', reason };
  }
}

function searchStopReason(state: PageState): string {
  const reason = [...state.warnings.keys()]
    .reverse()
    .find((kind) => SEARCH_STOP_KINDS.has(kind));

  return reason ?? 'stopped';
}

const SEARCH_STOP_KINDS: ReadonlySet<GrepWarningKind> = new Set([
  'file_bound',
  'entry_bound',
  'byte_bound',
  'deadline',
  'artifact_bound',
]);

function exhaustedBudgetReason(
  budget: GrepBudget,
): GrepWarningKind | undefined {
  if (budget.files === 0) return 'file_bound';

  if (budget.entries === 0) return 'entry_bound';

  if (budget.bytes === 0) return 'byte_bound';

  return undefined;
}

function createSearchPageState(
  context: ToolContext,
  submitted: ReadonlyArray<string>,
): PageState {
  return createPageState({
    maxBytes: artifactMaxBytes(context),
    mayCarryKnowledge: submitted.some((scope) => scope.startsWith('kb://')),
  });
}

function finishSearch(
  result: ToolResult,
  reports: ReadonlyArray<SearchScopeReport>,
  runStarts: ReadonlyArray<boolean>,
): ToolResult {
  const grouped = groupGrepResults(result, runStarts);

  if (grouped.status !== 'success') return grouped;

  return {
    ...grouped,
    complete:
      grouped.complete &&
      !reports.some((scope) =>
        ['indexed', 'stopped', 'unavailable'].includes(scope.outcome),
      ),
    scopes: reports,
    ...(grouped.results.some((item) => item.kind === 'chat') && {
      untrustedHistoryNotice: UNTRUSTED_HISTORY_NOTICE,
    }),
  };
}
