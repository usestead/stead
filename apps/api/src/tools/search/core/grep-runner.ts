/**
 * Content search over the locators this process can walk (grep-tool spec).
 *
 * The runner admits every scope once against the `grep` group; this module
 * compiles the patterns, resolves each scope into an engine `GrepScope` with
 * per-file `read` admission, and walks every scope to its end, a bound, or the
 * deadline. The engine's pages and the daemon's pages continue inside the call.
 */

import { type FsGrepConsumed } from '@workspace/machine-protocol';
import {
  decodeGrepCursor,
  GREP_LIMITS,
  runGrepScan,
  type CompiledGrepPatterns,
  type DecodedGrepCursor,
  type GrepBudget,
  type GrepPassage,
  type GrepScanInput,
  type GrepScanResult,
  type GrepScope,
  type GrepWarningKind,
} from '@workspace/native-file-tools';
import { z } from 'zod';

import { BUILT_IN_DEFAULTS } from '../../../instance-config/stead-config-defaults';

import { searchPassageNotice } from './search-adapter';
import {
  createGrepReadAdmission,
  type GrepReadAdmission,
} from './grep-admission';
import {
  executeMachineScope,
  isMachineGrepScope,
  type MachineGrepScope,
} from './grep-machine';
import { namedUnfinished } from './grep-machine-wire';
import { artifactMaxBytes } from '../../artifacts/spill';
import { finishGrepCall } from './grep-artifact';
import {
  addGrepPassages,
  addWarning,
  appendSegment,
  budgetAfter,
  createPageState,
  grepArtifactBytes,
  pageFixedReserve,
  type PageState,
  type SegmentPage,
} from './grep-page';
import {
  SEARCH_ADAPTER_POINT,
  type SearchProducerResult,
  type SearchProducerAdapter,
} from './search-adapter';
import {
  grepScopeStrings,
  machineBackendUnavailable,
  resolveScopes,
} from './grep-scopes';
import { type ResolvedScopes } from './grep-scope-shape';
import {
  GrepScopeFailure,
  groupGrepResults,
  unavailableSearchReason,
  type SearchCoreResult,
  unavailableSearchReason,
  type SearchCoreResult,
} from './grep-results';
import { UNTRUSTED_HISTORY_NOTICE } from '../prompts/untrusted-history-notice';
import { type ToolContext, type ToolResult } from '../../types';
import {
  compileSubmittedPatterns,
  grepWalkMs,
  scopesRequiredResult,
  searchArgumentsOf,
} from './grep-runner-input';

export const grepInputSchema = z.strictObject({
  patterns: z.array(z.string().min(1).max(512)).min(1).max(8),
  scopes: z.array(z.string().min(1)).min(1).max(16).optional(),
  literal: z.boolean().optional(),
  ignoreCase: z.boolean().optional(),
  limit: z.number().int().min(1).max(20).optional(),
  objective: z.string().min(1).max(2000).optional(),
});
export type GrepArguments = z.infer<typeof grepInputSchema> & {
  query?: string;
};

export async function executeGrep(
  context: ToolContext,
  input: GrepArguments,
): Promise<SearchCoreResult> {
  // The walk's deadline starts here, before scope resolution, so Knowledge
  // lookups, skill resolution, and Machine probes spend the walk's own time.
  const deadlineAt = Date.now() + grepWalkMs(context);
  context.abortSignal?.throwIfAborted();
  const root = context.workspaceRoot?.current();
  const submitted = grepScopeStrings(input, root);

  if (submitted === undefined) return scopesRequiredResult(context);
  const patterns = compileSubmittedPatterns(input);

  if ('status' in patterns) return patterns;

  const admission = createGrepReadAdmission(context);

  try {
    const resolved = await resolveScopes(context, submitted, admission, {
      deadlineAt,
      args: searchArgumentsOf(input),
      budget: grepBudget(context),
    });

    if ('result' in resolved) return resolved.result;

    if (resolved.scopeFailure !== undefined) return resolved.scopeFailure;

    return groupGrepResults(
      await scanPassages({
        context,
        input,
        patterns,
        admission,
        resolved,
        deadlineAt,
      }),
    );
  } finally {
    // A scope refusal can have counted files too, so the audit sees them on
    // every exit after resolution began, not only on a completed page.
    admission.recordRefusals();
  }
}

type SearchScopeReport = {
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
  scopes: Array<GrepScope>;
  machines: Array<MachineGrepScope>;
};

type SearchScopeResolution = {
  resolved: SearchResolvedScopes;
  scopeForSegment: Map<number, number>;
  producerScopes: Array<{
    adapter: SearchProducerAdapter;
    scope: string;
    index: number;
    reportIndex: number;
  }>;
};
/**
 * Search mode keeps adapter failures local to their submitted scope. Resolve
 * scopes independently, then walk admitted segments in scope order.
 */
export async function executeSearch(
  context: ToolContext,
  input: GrepArguments,
): Promise<ToolResult> {
  const deadlineAt = Date.now() + grepWalkMs(context);

  context.abortSignal?.throwIfAborted();
  const submitted = grepScopeStrings(input, context.workspaceRoot?.current());

  if (submitted === undefined) return scopesRequiredResult(context, 'search');

  if (input.query !== undefined)
    return runQuerySearch(context, input, submitted, deadlineAt);
  const patterns = compileSubmittedPatterns(input);

  if ('status' in patterns) return patterns;

  return runSearch({ context, input, submitted, patterns, deadlineAt });
}

async function runQuerySearch(
  context: ToolContext,
  input: GrepArguments,
  submitted: ReadonlyArray<string>,
  deadlineAt: number,
): Promise<ToolResult> {
  const admission = createGrepReadAdmission(context);
  const budget = grepBudget(context);
  const reports: Array<SearchScopeReport> = submitted.map((scope) => ({
    scope,
    outcome: 'unavailable',
    reason: 'unsupported_mode',
  }));
  const calls = submitted.map(async (scope, index) => {
    const schemeEnd = scope.indexOf('://');
    const scheme = schemeEnd < 0 ? '' : scope.slice(0, schemeEnd).toLowerCase();
    const adapter = SEARCH_ADAPTER_POINT.read().find(
      (candidate) => candidate.scheme === scheme,
    );

    if (adapter === undefined || adapter.source !== 'producer') {
      reports[index] = {
        scope,
        outcome: 'unavailable',
        reason: 'unsupported_mode',
      };

      return [];
    }

    const remaining = budgetAfter(
      budget,
      { files: 0, entries: 0, bytes: 0 },
      deadlineAt,
    );
    const call = adapter.produce('query', {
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
    });
    const timeoutMs = Math.max(0, deadlineAt - Date.now());
    const deadline = Promise.withResolvers<never>();
    const timer = setTimeout(
      () => deadline.reject(new Error('deadline')),
      timeoutMs,
    );
    const timeout = deadline.promise;

    try {
      const result = await Promise.race([call, timeout]);
      reports[index] = {
        scope,
        outcome: result.outcome,
        ...(result.reason !== undefined && { reason: result.reason }),
      };

      return [result] as const;
    } catch (error) {
      reports[index] = {
        scope,
        outcome: 'unavailable',
        reason: error instanceof Error && error.message === 'deadline'
          ? 'deadline'
          : error instanceof Error
            ? error.name || 'producer_error'
            : 'producer_error',
      };

      return [] as const;
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  });

  try {
    const produced = await Promise.all(calls);
    const ranked = new Map<
      string,
      { passage: GrepPassage; score: number; scope: number; rank: number }
    >();
    const admitted = new Set<string>();

    for (const [scopeIndex, values] of produced.entries()) {
      const result = values[0] as SearchProducerResult | undefined;

      if (result === undefined) continue;

      for (const [rank, passage] of result.passages.entries()) {
        const key = passage.item?.locator ?? passage.locator;

        if (!admitted.has(key)) {
          admitted.add(key);

          if (!admission.admit(key)) continue;
        }

        const found = ranked.get(key);
        const score = 1 / (60 + rank + 1);

        if (found !== undefined) found.score += score;
        else ranked.set(key, { passage, score, scope: scopeIndex, rank });
      }
    }

    const passages = [...ranked.values()]
      .sort(
        (left, right) =>
          right.score - left.score ||
          left.scope - right.scope ||
          left.rank - right.rank,
      )
      .map(({ passage }) => passage);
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


type SearchExecutionRequest = {
  context: ToolContext;
  input: GrepArguments;
  submitted: ReadonlyArray<string>;
  patterns: CompiledGrepPatterns;
  deadlineAt: number;
};

type SearchScopeRequest = {
  context: ToolContext;
  input: GrepArguments;
  submitted: ReadonlyArray<string>;
  reports: Array<SearchScopeReport>;
  admission: GrepReadAdmission;
  deadlineAt: number;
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

  try {
    const resolution = await resolveSearchScopes({
      context,
      input,
      submitted,
      reports,
      admission,
      deadlineAt,
    });
    if ('status' in resolution) return resolution;

    const result = await scanPassages({
      context,
      input,
      patterns,
      admission,
      resolved: resolution.resolved,
      deadlineAt,
      scopeReports: reports,
      scopeForSegment: resolution.scopeForSegment,
      toolName: 'search',
      producerScopes: resolution.producerScopes,
    });

    return finishSearch(result, reports);
  } finally {
    admission.recordRefusals();
  }
}

function finishSearch(
  result: ToolResult,
  reports: ReadonlyArray<SearchScopeReport>,
): ToolResult {
  const grouped = groupGrepResults(result);

  if (grouped.status !== 'success') return grouped;

  const scopes = reports.map((report) =>
    report.outcome === 'complete' && !grouped.complete
      ? { ...report, outcome: 'stopped' as const }
      : report,
  );

  return {
    ...grouped,
    complete:
      grouped.complete &&
      !scopes.some((scope) =>
        ['indexed', 'stopped', 'unavailable'].includes(scope.outcome),
      ),
    scopes,
    ...(grouped.results.some((item) => item.kind === 'chat') && {
      untrustedHistoryNotice: UNTRUSTED_HISTORY_NOTICE,
    }),
  };
}

async function resolveSearchScopes({
  context,
  input,
  submitted,
  reports,
  admission,
  deadlineAt,
}: SearchScopeRequest): Promise<SearchScopeResolution | GrepToolError> {
  const producerScopes: SearchScopeResolution['producerScopes'] = [];
  const resolved: SearchResolvedScopes = { scopes: [], machines: [] };
  const scopeForSegment = new Map<number, number>();
  const budget = grepBudget(context);
  let nextSegmentIndex = 0;

  for (const [index, scope] of submitted.entries()) {
    const schemeEnd = scope.indexOf('://');
    const scheme = schemeEnd < 0 ? '' : scope.slice(0, schemeEnd).toLowerCase();
    const adapter = SEARCH_ADAPTER_POINT.read().find(
      (candidate) => candidate.scheme === scheme,
    );

    if (adapter?.source === 'producer') {
      const segmentIndex = nextSegmentIndex++;
      scopeForSegment.set(segmentIndex, index);
      producerScopes.push({
        adapter,
        scope,
        index: segmentIndex,
        reportIndex: index,
      });
      continue;
    }

    const outcome = await resolveScopes(context, [scope], admission, {
      deadlineAt,
      args: searchArgumentsOf(input),
      budget,
    });

    if ('result' in outcome) {
      const reason = machineBackendUnavailable(context, scope)
        ? 'machine_unavailable'
        : unavailableSearchReason(outcome.result);

      if (reason === undefined) return outcome.result;
      reports[index] = { scope, outcome: 'unavailable', reason };
      continue;
    }

    const expansion = [...outcome.scopes, ...(outcome.machines ?? [])].sort(
      (left, right) => left.index - right.index,
    );

    for (const item of expansion) {
      const segmentIndex = nextSegmentIndex++;
      scopeForSegment.set(segmentIndex, index);

      if (isMachineGrepScope(item))
        resolved.machines.push({ ...item, index: segmentIndex });
      else resolved.scopes.push({ ...item, index: segmentIndex });
    }
  }

  return { resolved, scopeForSegment, producerScopes };
}

type ScanRequest = {
  readonly context: ToolContext;
  readonly input: GrepArguments;
  readonly patterns: CompiledGrepPatterns;
  readonly admission: GrepReadAdmission;
  readonly resolved: ResolvedScopes;
  readonly producerScopes?: SearchScopeResolution['producerScopes'];
  /** The instant the walk stops, computed at `executeGrep` entry. */
  readonly deadlineAt: number;
  readonly scopeReports?: Array<SearchScopeReport>;
  readonly scopeForSegment?: ReadonlyMap<number, number>;
  readonly toolName?: 'search';
};
/**
 * One ordered unit of work, in scope order: an installation scope the engine
 * walks in process (Knowledge or skill), or a Machine scope whose own
 * `fs.grep` pages run on its box.
 */
type GrepSegment =
  | GrepScope
  | MachineGrepScope
  | SearchScopeResolution['producerScopes'][number];

/** Walk the call's scopes in submitted order; the caller records what policy hid. */
async function scanPassages(request: ScanRequest): Promise<ToolResult> {
  const { patterns, resolved } = request;

  const state = createPageState({
    maxBytes: artifactMaxBytes(request.context),
    // A scope's registered adapter supplies the notice its passages need.
    mayCarryKnowledge: segmentsOf(
      resolved,
      request.producerScopes ?? [],
    ).some(
      (segment) =>
        !('adapter' in segment) &&
        !isMachineGrepScope(segment) &&
        searchPassageNotice(segment.locatorPrefix) !== undefined,
    ),
  });

  const failure = await walkSegments(request, state, patterns);

  if (failure !== undefined) return failure;

  const finishInput = {
    patterns: request.input.patterns,
    objective: request.input.objective,
    toolName: request.toolName,
  };

  return finishGrepCall(
    state,
    request.context,
    request.input.limit ?? GREP_LIMITS.filesPerPage,
    finishInput,
  );
}

async function walkSegments(
  request: ScanRequest,
  state: PageState,
  patterns: CompiledGrepPatterns,
): Promise<ToolResult | undefined> {
  const budget = grepBudget(request.context);
  const { deadlineAt } = request;

  for (const segment of segmentsOf(
    request.resolved,
    request.producerScopes ?? [],
  )) {
    if (!state.complete) break;

    const remaining = budgetAfter(budget, state.consumed, deadlineAt);

    if (remaining.deadlineMs <= 0) {
      endAtDeadline(state);
      break;
    }

    const failure = await runSegment({
      request,
      state,
      patterns,
      segment,
      budget: remaining,
      progressed: state.progressed,
      startNewRun: request.toolName === 'search',
    });

    const reported = reportSegmentFailure(request, segment, failure);

    if (reported !== undefined) return reported;
  }

  return undefined;
}

function reportSegmentFailure(
  request: ScanRequest,
  segment: GrepSegment,
  failure: ToolResult | undefined,
): ToolResult | undefined {
  if (failure === undefined) return undefined;

  if (failure.status !== 'error') return failure;

  const reportIndex =
    request.scopeForSegment?.get(segment.index) ?? segment.index;

  const report = request.scopeReports?.[reportIndex];
  const reason = unavailableSearchReason(failure);

  if (report === undefined || reason === undefined) return failure;

  report.outcome = 'unavailable';
  report.reason = reason;

  return undefined;
}

/** End the walk at the call deadline with the warning the spec requires. */
function endAtDeadline(state: PageState): void {
  state.complete = false;
  addWarning(state, 'deadline');
}

/** End the walk where the artifact has no room for another passage. */
function endAtArtifactBound(state: PageState): void {
  state.complete = false;

  if (!state.warnings.has('artifact_bound'))
    addWarning(state, 'artifact_bound');
}

/**
 * The submitted scopes in index order, one segment each: the engine walks one
 * installation scope under the page budget the call has left, and a Machine
 * scope runs its own `fs.grep` pages (design D7).
 */
function segmentsOf(
  resolved: ResolvedScopes,
  producers: SearchScopeResolution['producerScopes'] = [],
): ReadonlyArray<GrepSegment> {
  return [...resolved.scopes, ...(resolved.machines ?? []), ...producers].sort(
    (left, right) => left.index - right.index,
  );
}

/** What one segment is asked with, under the budget earlier segments left. */
type SegmentRun = {
  readonly request: ScanRequest;
  /** The call's artifact text, which every segment's passages extend. */
  readonly state: PageState;
  readonly patterns: CompiledGrepPatterns;
  readonly segment: GrepSegment;
  readonly budget: GrepBudget;

  /** Whether the call already progressed in an earlier segment. */
  readonly progressed: boolean;
  /** Search scopes start distinct runs even when their file locator repeats. */
  startNewRun: boolean;
};

/** Run one segment: the engine walks an installation scope, a Machine its own. */
async function runSegment(run: SegmentRun): Promise<ToolResult | undefined> {
  if ('adapter' in run.segment) return runProducerSegment(run, run.segment);

  return isMachineGrepScope(run.segment)
    ? runMachineSegment(run, run.segment)
    : runEngineSegment(run, run.segment);
}
async function runProducerSegment(
  run: SegmentRun,
  segment: SearchScopeResolution['producerScopes'][number],
): Promise<ToolResult | undefined> {
  const report = run.request.scopeReports?.[segment.reportIndex];

  try {
    const result = await segment.adapter.produce(
      run.request.input.literal === true ? 'literal' : 'regex',
      {
        context: run.request.context,
        scope: segment.scope,
        index: segment.reportIndex,
        args: searchArgumentsOf(run.request.input),
        budget: run.budget,
        deadlineAt: run.request.deadlineAt,
        admission: run.request.admission,
      },
    );

    if (report !== undefined) {
      report.outcome = result.outcome;
      report.reason = result.reason;
    }

    run.state.consumed.bytes += result.bytesRead ?? 0;
    keepPassages(run, result.passages);
  } catch (error) {
    if (report !== undefined) {
      report.outcome = 'unavailable';
      report.reason = error instanceof Error ? error.name : 'producer_error';
    }
  }

  return undefined;
}

/**
 * Keep one page's passages in the call's artifact text, or end the call at the
 * artifact bound. True while the artifact takes the passage.
 */
function keepPassages(
  run: SegmentRun,
  passages: ReadonlyArray<GrepPassage>,
): boolean {
  if (addGrepPassages(run.state.artifact, passages, run.startNewRun)) {
    if (passages.length > 0) run.startNewRun = false;

    return true;
  }

  endAtArtifactBound(run.state);

  return false;
}

/** One Machine scope, which pages over `fs.grep` on its own box. */
async function runMachineSegment(
  run: SegmentRun,
  scope: MachineGrepScope,
): Promise<ToolResult | undefined> {
  const machine = await executeMachineScope({
    context: run.request.context,
    scope,
    args: searchArgumentsOf(run.request.input),
    budget: run.budget,
    progressed: run.progressed,
    admission: run.request.admission,
    keepPassages: (passages) => keepPassages(run, passages),
  });

  if (machine.status === 'error') {
    chargeFailedSegment(run.state, machine.consumed);

    return machine.result;
  }

  const { page } = machine;

  const unfinished =
    page.unfinished === undefined
      ? undefined
      : namedUnfinished(scope, page.unfinished, run.request.admission);

  appendSegment(
    run.state,
    {
      complete: page.complete,
      warnings: page.warnings,
      consumed: page.consumed,
      progressed: page.progressed,
      unfinished,
      ignored: page.ignored,
    },
    run.request.admission,
  );

  if (page.complete !== true) run.state.complete = false;

  return undefined;
}

/** A scope that failed after successful pages still spent the call's bounds. */
function chargeFailedSegment(
  state: PageState,
  consumed: FsGrepConsumed | undefined,
): void {
  if (consumed === undefined) return;

  state.consumed.files += consumed.files;
  state.consumed.entries += consumed.entries;
  state.consumed.bytes += consumed.bytes;
}

/**
 * The one hash a call binds its internal engine cursors to. No cursor leaves
 * the call, so a fixed value is all the codec needs.
 */
const INTERNAL_CURSOR_HASH = 'grep-walk';

/**
 * An installation walk has no file page: one call walks the scope until the
 * artifact has no bytes left, a bound stops it, or it reaches the end. The
 * artifact passes the engine the bytes it has left as the page budget (design
 * D7), and the engine ends that page just before the bound for the cursor and
 * warnings line it reserves; the artifact then stops the walk at the bound
 * itself.
 */
const NO_FILE_LIMIT = Number.MAX_SAFE_INTEGER;

/** The bound or deadline that ended an engine page, when one did. */
const PAGE_STOP_KINDS: ReadonlySet<GrepWarningKind> = new Set([
  'file_bound',
  'entry_bound',
  'byte_bound',
  'deadline',
]);

/**
 * One installation scope, walked by the shared engine with no file page: each
 * engine call takes the bytes the artifact has left as its page budget, and
 * every page resumes from the engine's own cursor. A page the engine cut
 * inside a file still continues, so the artifact never loses a line of the
 * walk; a page the artifact byte budget ended stops the whole call.
 */
async function runEngineSegment(
  run: SegmentRun,
  scope: GrepScope,
): Promise<ToolResult | undefined> {
  let walk: PageWalk = {
    cursor: undefined,
    progressed: run.progressed,
    budget: run.budget,
  };

  try {
    for (;;) {
      const scan = await runGrepScan(engineInput(run, scope, walk));
      appendSegment(run.state, enginePage(scan), run.request.admission);

      // The artifact may reject the passage that overflowed its bound; the
      // walk then stops with the artifact bound, not a page stop.
      if (!keepPassages(run, scan.results)) return undefined;
      const next = nextPage(scan, walk, run.request.deadlineAt);

      if (next === undefined) {
        endSegment(run, scan);

        return undefined;
      }

      // A page that kept nothing and has the same budget left would repeat
      // itself forever: its own reserve left no room for the passage it met.
      if (scan.results.length === 0) {
        endAtArtifactBound(run.state);

        return undefined;
      }

      walk = next;
    }
  } catch (error) {
    if (error instanceof GrepScopeFailure) {
      chargeFailedSegment(run.state, error.consumed);

      return error.result;
    }

    throw error;
  }
}

/** How the engine's next internal page resumes. */
type PageWalk = {
  readonly cursor: DecodedGrepCursor | undefined;
  readonly progressed: boolean;
  readonly budget: GrepBudget;
};

/**
 * One engine call: the page budget is the artifact text's bytes left, so the
 * page ends where the artifact would have no room for its next passage.
 */
function engineInput(
  run: SegmentRun,
  scope: GrepScope,
  walk: PageWalk,
): GrepScanInput {
  return {
    scopes: [scope],
    patterns: run.patterns,
    onCandidate: (locator) =>
      Promise.resolve(run.request.admission.admit(locator)),
    budget: {
      ...walk.budget,
      limit: NO_FILE_LIMIT,
      pageUnits: Math.max(
        0,
        run.state.artifact.maxBytes - grepArtifactBytes(run.state.artifact),
      ),
      fixedReserve: 0,
    },
    cursor: walk.cursor,
    inputHash: INTERNAL_CURSOR_HASH,
    now: Date.now,
    progressed: walk.progressed,
  };
}

/**
 * Record the engine page that ended a segment: a page that stopped without a
 * bound filled its own page budget, so the artifact has no bytes left for the
 * passage after it.
 */
function endSegment(run: SegmentRun, scan: GrepScanResult): void {
  if (scan.complete === true) return;

  if (stoppedAtBound(scan)) run.state.complete = false;
  else endAtArtifactBound(run.state);
}

/** Whether a bound or the deadline ended an engine page. */
function stoppedAtBound(scan: GrepScanResult): boolean {
  return scan.warnings.some((warning) => PAGE_STOP_KINDS.has(warning.kind));
}

/** The next internal page's state, or undefined when the walk ends here. */
function nextPage(
  scan: GrepScanResult,
  walk: PageWalk,
  deadlineAt: number,
): PageWalk | undefined {
  if (scan.complete || scan.cursor === undefined) return undefined;

  if (stoppedAtBound(scan)) return undefined;
  const cursor = decodeGrepCursor(scan.cursor, INTERNAL_CURSOR_HASH);

  if ('error' in cursor) return undefined;

  return {
    cursor,
    progressed: walk.progressed || scan.progressed,
    budget: budgetAfter(walk.budget, scan.consumed, deadlineAt),
  };
}

/** The engine's own page, as the call's segment shape. */
function enginePage(scan: GrepScanResult): SegmentPage {
  return {
    complete: scan.complete,
    warnings: scan.warnings,
    consumed: scan.consumed,
    progressed: scan.progressed,
    ...(scan.unfinished !== undefined && { unfinished: scan.unfinished }),
    ...(scan.ignored !== undefined && { ignored: scan.ignored }),
  };
}

/**
 * What one call may walk with: the operator's `tools.grep` bounds (an unset
 * bound stays `null`) and one internal page of the engine or the daemon. Every
 * segment derives its own remaining time from the call deadline.
 */
function grepBudget(context: ToolContext): GrepBudget {
  const bounds = context.searchBounds ?? BUILT_IN_DEFAULTS.tools.search;

  return {
    files: bounds.maxFilesExamined,
    entries: bounds.maxEntriesListed,
    bytes: bounds.maxBytesRead,
    maxFileBytes: bounds.maxFileBytes,
    deadlineMs: 0,
    limit: GREP_LIMITS.filesPerPage,
    pageUnits: GREP_LIMITS.pageCodeUnits,
    fixedReserve: pageFixedReserve(),
  };
}

export function grepSearchBudget(context: ToolContext): GrepBudget {
  return grepBudget(context);
}
