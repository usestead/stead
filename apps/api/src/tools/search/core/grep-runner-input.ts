import {
  compileGrepPatterns,
  GREP_LIMITS,
  type CompiledGrepPatterns,
  type GrepBudget,
} from '@workspace/native-file-tools';

import {
  invalidInputResult,
  invalidPatternResult,
  type GrepToolError,
} from './grep-results';
import type { GrepArguments } from './grep-runner';
import { BUILT_IN_DEFAULTS } from '../../../instance-config/stead-config-defaults';
import type { GrepSearchArguments } from './grep-machine';
import type { ToolContext } from '../../types';
import { pageFixedReserve } from './grep-page';

export function grepWalkMs(context: ToolContext): number {
  const timeoutMs =
    context.timeoutMs ??
    (context.callTimeoutSeconds ?? BUILT_IN_DEFAULTS.tools.callTimeoutSeconds) *
      1000;

  return timeoutMs - Math.min(timeoutMs / 2, Math.max(5000, timeoutMs / 10));
}

/** Call-wide bounds shared by walked and producer search scopes. */
export function grepBudget(context: ToolContext): GrepBudget {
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

export function searchArgumentsOf(input: GrepArguments): GrepSearchArguments {
  return {
    patterns: input.patterns,
    literal: input.literal === true,
    ignoreCase: input.ignoreCase === true,
  };
}

/** Compile the disjunction, or the refusal that names the offending index. */
export function compileSubmittedPatterns(
  input: GrepArguments,
): CompiledGrepPatterns | GrepToolError {
  const oversized = input.patterns.findIndex(
    (pattern) =>
      Buffer.byteLength(pattern, 'utf8') > GREP_LIMITS.maxPatternBytes,
  );

  if (oversized !== -1) {
    return invalidPatternResult(
      oversized,
      `pattern exceeds ${GREP_LIMITS.maxPatternBytes} UTF-8 bytes`,
    );
  }

  const compiled = compileGrepPatterns({
    patterns: input.patterns,
    literal: input.literal === true,
    ignoreCase: input.ignoreCase === true,
  });

  return compiled.ok
    ? compiled.compiled
    : invalidPatternResult(compiled.index, compiled.message);
}

/** The scope kinds this process can serve, without leaking identifiers. */
export function scopesRequiredResult(
  context: ToolContext,
  toolName: 'grep' | 'search' = 'grep',
): GrepToolError {
  const kinds: Array<string> = [];

  if (context.localMachine !== undefined)
    kinds.push('paths on the current Machine');

  if (context.machines !== undefined) kinds.push('machine:// locators');

  if (context.knowledgeResolver !== undefined) kinds.push('kb:// locators');

  if (context.skillCatalog !== undefined) kinds.push('skill:// locators');

  return invalidInputResult(
    kinds.length === 0
      ? `${toolName} requires scopes, and this process has no searchable backend.`
      : `${toolName} requires scopes: this process can search ${joinKinds(kinds)}.`,
  );
}

function joinKinds(kinds: ReadonlyArray<string>): string {
  if (kinds.length === 1) return kinds[0];

  return `${kinds.slice(0, -1).join(', ')}, and ${kinds.at(-1)}`;
}
