import { posix } from 'node:path';
import {
  EntryKind,
  PathWalkStop,
  type FindPathsResponse,
  type PathMatch,
  type PathWalkEnd,
} from '@workspace/machine-protocol';
import { redactProtectedString } from '@workspace/runtime-safety';
import {
  formatMachineLocator,
  parseMachineLocator,
} from '../../locators/machine-locator';
import type { MachineTarget } from '../../machines/workspace-path';
import { artifactMaxBytes } from '../artifacts/spill';
import {
  machineBudgetMs,
  machineCallEnvelope,
  machineConnector,
} from '../machine-call';
import { admitDerivedCall } from '../permissions/admit';
import type { ToolContext } from '../types';

const ENTRY_BUDGET = 50_000;
const MAX_WALK_MS = 5000;
const MAX_RESULTS = 5000;

export type GlobEntry = {
  readonly kind: 'file' | 'directory';
  readonly locator: string;
};

export type WalkStop =
  | 'deadline'
  | 'entry_bound'
  | 'result_bound'
  | 'machine_failure';

export type GlobWalk = {
  readonly entries: ReadonlyArray<GlobEntry>;
  readonly stop?: WalkStop;
};

type WalkState = {
  readonly entries: Map<string, GlobEntry>;
  readonly deadline: number;
  readonly maxBytes: number;
  bytes: number;
  remaining: number;
};

export async function globWalk(
  context: ToolContext,
  scopes: ReadonlyArray<MachineTarget>,
  pattern: string,
): Promise<GlobWalk> {
  const state: WalkState = {
    entries: new Map(),
    deadline:
      Date.now() +
      Math.max(1, machineBudgetMs(context, MAX_WALK_MS + 250) - 250),
    maxBytes: artifactMaxBytes(context),
    bytes: 0,
    remaining: ENTRY_BUDGET,
  };

  for (const scope of scopes) {
    const stop = await walkScope(context, scope, pattern, state);

    if (stop !== undefined)
      return { entries: [...state.entries.values()], stop };
  }

  return { entries: [...state.entries.values()] };
}

async function walkScope(
  context: ToolContext,
  scope: MachineTarget,
  pattern: string,
  state: WalkState,
): Promise<WalkStop | undefined> {
  const budgetMs = state.deadline - Date.now();

  if (budgetMs <= 0) return 'deadline';

  if (state.remaining === 0) return 'entry_bound';
  const connector = machineConnector(context);

  if (connector === undefined) return 'machine_failure';

  try {
    const stream = connector.findPaths(
      scope.name,
      { path: scope.path, pattern, entryBudget: state.remaining },
      {
        signal: context.abortSignal,
        envelope: machineCallEnvelope(context, budgetMs + 100),
      },
    );

    return await consumeScope(context, scope, state, stream);
  } catch {
    context.abortSignal?.throwIfAborted();

    return Date.now() >= state.deadline ? 'deadline' : 'machine_failure';
  }
}

async function consumeScope(
  context: ToolContext,
  scope: MachineTarget,
  state: WalkState,
  stream: AsyncIterable<FindPathsResponse>,
): Promise<WalkStop | undefined> {
  let end: PathWalkEnd | undefined;
  let candidates = 0;

  for await (const { event } of stream) {
    context.abortSignal?.throwIfAborted();

    if (Date.now() >= state.deadline) return 'deadline';

    if (end !== undefined || event.case === undefined) return 'machine_failure';

    if (event.case === 'end') {
      end = event.value;
      continue;
    }

    candidates += 1;

    if (candidates > state.remaining) return 'machine_failure';

    const stop = keepMatch(context, scope, event.value, state);

    if (stop !== undefined) return stop;
  }

  return finishScope(state, end, candidates);
}

function finishScope(
  state: WalkState,
  end: PathWalkEnd | undefined,
  candidates: number,
): WalkStop | undefined {
  if (
    end === undefined ||
    !Number.isInteger(end.entriesExamined) ||
    end.entriesExamined < candidates ||
    end.entriesExamined > state.remaining
  )
    return 'machine_failure';
  state.remaining -= end.entriesExamined;

  switch (end.stop) {
    case PathWalkStop.COMPLETE:
      return undefined;
    case PathWalkStop.DEADLINE:
      return 'deadline';
    case PathWalkStop.ENTRY_BOUND:
      return 'entry_bound';
    default:
      return 'machine_failure';
  }
}

function keepMatch(
  context: ToolContext,
  scope: MachineTarget,
  match: PathMatch,
  state: WalkState,
): WalkStop | undefined {
  const kind = matchKind(match.kind);

  if (kind === undefined || !validComponents(match.components))
    return 'machine_failure';
  const path = posix.join(scope.path, ...match.components);
  const locator = formatMachineLocator(scope.name, path);

  if (locator === undefined || !samePath(locator, scope.name, path))
    return undefined;

  if (state.entries.has(locator)) return undefined;

  if (
    [path, locator].some(
      (value) =>
        redactProtectedString(value, context.configuredCredentials) !== value,
    )
  )
    return undefined;

  if (
    admitDerivedCall(context, {
      tool: 'read',
      args: { path: locator },
      rejectTexts: [path],
    })?.decision !== 'allow'
  )
    return undefined;

  const entry = { kind, locator };

  const bytes =
    Buffer.byteLength(entryLine(entry)) + (state.entries.size > 0 ? 1 : 0);

  if (state.entries.size >= MAX_RESULTS || state.bytes + bytes > state.maxBytes)
    return 'result_bound';
  state.entries.set(locator, entry);
  state.bytes += bytes;

  return undefined;
}

function validComponents(components: ReadonlyArray<string>): boolean {
  return (
    components.length > 0 &&
    components.every(
      (part) =>
        part !== '' &&
        part !== '.' &&
        part !== '..' &&
        !part.includes('/') &&
        !part.includes('\0'),
    )
  );
}

function matchKind(kind: EntryKind): GlobEntry['kind'] | undefined {
  if (kind === EntryKind.FILE) return 'file';

  if (kind === EntryKind.DIRECTORY) return 'directory';

  return undefined;
}

function samePath(locator: string, name: string, path: string): boolean {
  const parsed = parseMachineLocator(locator);

  return (
    parsed.kind === 'path' &&
    parsed.selector === undefined &&
    parsed.name === name &&
    parsed.path === path &&
    !/[\r\n\u2028\u2029]/u.test(locator)
  );
}

export function entryLine(entry: GlobEntry): string {
  return `${entry.kind} ${entry.locator}`;
}
