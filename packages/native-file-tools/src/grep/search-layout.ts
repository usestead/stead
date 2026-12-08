import { neutralizeReservedDelimiters } from "@workspace/runtime-safety";

import { oneLine } from "../model-text";

/** A valid outcome that may be rendered in a search scope notice. */
export type SearchScopeOutcome =
  | "indexed"
  | "stopped"
  | "degraded"
  | "unavailable";

/** The scope details used by the search renderer and its layout reserve. */
export interface SearchScopeNotice {
  readonly scope: string;
  readonly outcome: SearchScopeOutcome;
  readonly reason?: string;
}

export function isSearchScopeOutcome(
  value: unknown,
): value is SearchScopeOutcome {
  return (
    value === "indexed" ||
    value === "stopped" ||
    value === "degraded" ||
    value === "unavailable"
  );
}

const SCOPE_LINE_UNITS = 2000;
const SCOPE_TOTAL_UNITS = 4000;
const SCOPE_CONTENT_UNITS = SCOPE_TOTAL_UNITS - 100;

function renderedUnits(text: string): number {
  return neutralizeReservedDelimiters(text).length;
}

function prefixWithinUnits(text: string, units: number): string {
  let low = 0;
  let high = text.length;

  while (low < high) {
    const middle = Math.ceil((low + high) / 2);

    if (renderedUnits(text.slice(0, middle)) <= units) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }

  return text.slice(0, low);
}

function scopeDetail(notice: SearchScopeNotice): string {
  if (notice.outcome === "unavailable" && notice.reason !== undefined) {
    return ` (${oneLine(notice.reason)})`;
  }

  if (notice.outcome === "indexed") {
    return "; a missing match does not prove absence";
  }

  return "";
}

function scopeNoticeLine(notice: SearchScopeNotice): string {
  const prefix = "[scope ";
  const suffix = `: ${notice.outcome}${scopeDetail(notice)}]`;

  const boundedSuffix =
    renderedUnits(suffix) > SCOPE_LINE_UNITS / 2
      ? `${prefixWithinUnits(suffix.slice(0, -1), SCOPE_LINE_UNITS / 2 - 2)}…]`
      : suffix;

  const room =
    SCOPE_LINE_UNITS - renderedUnits(prefix) - renderedUnits(boundedSuffix);

  const spelling = oneLine(notice.scope);

  const shown =
    renderedUnits(prefix + spelling + boundedSuffix) <= SCOPE_LINE_UNITS
      ? spelling
      : `${prefixWithinUnits(spelling, room - 1)}…`;

  return `${prefix}${shown}${boundedSuffix}`;
}

/** Render the bounded scope lines, with an explicit count when lines do not fit. */
export function renderSearchScopeLines(
  scopes: ReadonlyArray<SearchScopeNotice>,
): Array<string> {
  const lines: Array<string> = [];
  let units = 0;
  let omitted = 0;

  for (const [index, scope] of scopes.entries()) {
    const line = scopeNoticeLine(scope);
    const added = renderedUnits(`${line}\n`);

    if (units + added <= SCOPE_CONTENT_UNITS) {
      lines.push(line);
      units += added;
    } else {
      omitted = scopes.length - index;
      break;
    }
  }

  if (omitted > 0) {
    lines.push(`[scope notices omitted: ${String(omitted)}]`);
  }

  return lines;
}

/** Rendered width of search scope notices with their separating newlines. */
export function grepSearchScopeUnits(
  scopes: ReadonlyArray<SearchScopeNotice>,
): number {
  return renderedUnits(
    renderSearchScopeLines(scopes)
      .map((line) => `${line}\n`)
      .join(""),
  );
}

/** Upper bound for scope lines and their omitted-count line. */
export function grepSearchScopeUpperBound(scopeCount: number): number {
  if (scopeCount === 0) return 0;

  return (
    SCOPE_CONTENT_UNITS +
    renderedUnits(`[scope notices omitted: ${String(scopeCount)}]\n`)
  );
}

/** Rendered width of a search notice and its separating newline. */
export function grepSearchNoticeUnits(notice: string | undefined): number {
  return notice === undefined || notice.length === 0
    ? 0
    : renderedUnits(`notice: ${notice}\n`);
}
