/**
 * The closed results and internal failure type every `search` scope
 * resolution shares. Kept apart from the tool so the Knowledge and skill
 * backends can refuse without importing the tool that registered them.
 */

import {
  GrepPortError,
  parsePassageLocator,
  type GrepPassage,
} from '@workspace/native-file-tools';
import { isNumber, isRecord, isString } from '@workspace/runtime-safety';

import { type ToolResult } from '../../types';

export type GrepCorpusItem = {
  readonly locator: string;
  readonly kind: 'file' | 'knowledge' | 'skill' | 'chat' | 'artifact';
  readonly title?: string;
  readonly passages: ReadonlyArray<GrepPassage>;
};

type GroupedSuccess = {
  readonly status: 'success';
  readonly artifact?: string;
  readonly results: ReadonlyArray<GrepCorpusItem>;
  readonly complete?: boolean;
  readonly warnings?: ReadonlyArray<{
    readonly kind: string;
    readonly count: number;
  }>;
  readonly unfinishedFile?: string;
  readonly ranking?: unknown;
  readonly display?: unknown;
  readonly ignored?: unknown;
  readonly untrustedHistoryNotice?: string;
};

export type SearchCoreResult = GrepToolError | GroupedSuccess;

/** The error half of a tool result, which a scope refusal always is. */
export type GrepToolError = Extract<ToolResult, { status: 'error' }>;

export function unavailableSearchReason(
  result: GrepToolError,
): string | undefined {
  switch (result.type) {
    case 'machine_unavailable':
    case 'machine_not_found':
    case 'machine_identity_mismatch':
    case 'machine_update_required':
    case 'machine_protocol_error':
    case 'machine_unusable':
    case 'path_not_registered':
    case 'timed_out':
    case 'limit_reached':
    case 'knowledge_space_unavailable':
    case 'knowledge_space_not_configured':
    case 'knowledge_space_not_found':
    case 'skill_catalog_unavailable':
    case 'skill_unavailable':
    case 'not_found':
      return result.type;
    default:
      return undefined;
  }
}

/** Narrow a result to the error half, so a refusal keeps its message. */
export function isGrepToolError(result: ToolResult): result is GrepToolError {
  return result.status === 'error';
}

export function groupGrepResults(
  result: ToolResult,
  runStarts?: ReadonlyArray<boolean>,
): SearchCoreResult {
  if (result.status !== 'success') return result;

  if (!isGrepPassages(result.results))
    throw new TypeError('The grep scan returned an invalid passages list.');

  const grouped: Array<MutableCorpusItem> = [];

  for (const [index, passage] of result.results.entries()) {
    const locator =
      passage.item?.locator ??
      parsePassageLocator(passage.locator)?.file ??
      passage.locator;

    const previous = grouped.at(-1);

    let item =
      previous?.locator === locator &&
      previous.kind === (passage.item?.kind ?? previous.kind)
        ? previous
        : undefined;

    if (item === undefined || (index > 0 && runStarts?.[index] === true)) {
      item = newCorpusItem(locator, passage);
      grouped.push(item);
    }

    item.passages.push(passage);
  }

  return { ...result, results: grouped };
}

type MutableCorpusItem = Omit<GrepCorpusItem, 'passages'> & {
  readonly passages: Array<GrepPassage>;
};

function newCorpusItem(
  locator: string,
  passage: GrepPassage,
): MutableCorpusItem {
  return {
    locator,
    kind:
      passage.item?.kind ??
      (locator.startsWith('kb://')
        ? 'knowledge'
        : locator.startsWith('skill://')
          ? 'skill'
          : 'file'),
    ...(passage.item?.title !== undefined && { title: passage.item.title }),
    passages: [],
  };
}

function isGrepPassages(value: unknown): value is ReadonlyArray<GrepPassage> {
  return (
    Array.isArray(value) &&
    value.every(
      (passage) =>
        isRecord(passage) &&
        isString(passage.locator) &&
        isString(passage.content) &&
        Array.isArray(passage.matches) &&
        passage.matches.every(isNumber) &&
        (passage.cut === undefined || passage.cut === true) &&
        (passage.truncated === undefined || passage.truncated === true) &&
        (passage.incomplete === undefined || passage.incomplete === true),
    )
  );
}

/**
 * A scope that failed while the engine walked it. The walk itself has no
 * result vocabulary, so the port carries the closed result the call returns.
 */
export class GrepScopeFailure extends GrepPortError {
  constructor(readonly result: GrepToolError) {
    super(result.message);
  }
}

export function invalidInputResult(message: string): GrepToolError {
  return { status: 'error', type: 'invalid_input', message };
}

export function invalidPatternResult(
  index: number,
  message: string,
): GrepToolError {
  return {
    status: 'error',
    type: 'invalid_pattern',
    message: `Pattern ${index}: ${message}`,
  };
}

export function invalidPathResult(message: string): GrepToolError {
  return { status: 'error', type: 'invalid_path', message };
}

/**
 * The one refusal for a selector-shaped colon in a `kb://` or `skill://`
 * scope: search parses no selector, so the message names the escape that keeps
 * the colon literal text.
 */
export function selectorColonResult(scheme: 'kb' | 'skill'): GrepToolError {
  return invalidPathResult(
    `Write a literal colon in a ${scheme}:// scope as %3A; search parses no selector.`,
  );
}

export function unsupportedGlobResult(operator: string): GrepToolError {
  return invalidPathResult(
    `The glob operator \`${operator}\` is not supported; write \`*\`, \`**\`, and \`?\` instead.`,
  );
}

/** The one result a missing path and a `read`-refused path both return. */
export function notFoundResult(): GrepToolError {
  return { status: 'error', type: 'not_found', message: 'File not found.' };
}

/** A Machine scope on a process with no Machine surface. */
export function machineUnsupportedResult(): GrepToolError {
  return invalidPathResult(
    'Machine locators are not available on this process.',
  );
}
