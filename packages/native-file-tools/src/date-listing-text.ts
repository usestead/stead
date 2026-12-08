import {
  isNumber,
  isRecord,
  type UnknownRecord,
} from "@workspace/runtime-safety";

/** Header for a Chat index whose message rows are restricted to a date window. */
export function dateChatIndexHeader(result: UnknownRecord): string {
  const path = nonEmptyString(result.path) ? oneLine(result.path) : "";

  const dateSelector = nonEmptyString(result.dateSelector)
    ? oneLine(result.dateSelector)
    : undefined;

  const range = result.shownSeqRange;

  if (
    isRecord(range) &&
    isNumber(range.startSeq) &&
    Number.isSafeInteger(range.startSeq) &&
    range.startSeq > 0 &&
    isNumber(range.endSeq) &&
    Number.isSafeInteger(range.endSeq) &&
    range.endSeq >= range.startSeq
  )
    return dateSelector
      ? `${path}:${dateSelector},M${range.startSeq}-${range.endSeq}`
      : `${path}:M${range.startSeq}-${range.endSeq}`;

  return dateSelector ? `${path}:${dateSelector}` : `${path}: empty`;
}

/** Continuation text for a Chat date listing with an explicit locator. */
export function dateListingContinuationLine(
  result: UnknownRecord,
  nextOffset: number,
): string | undefined {
  if (
    result.kind !== "directory" ||
    !nonEmptyString(result.continuationLocator)
  )
    return undefined;

  const { entryCount } = result;

  const label =
    isNumber(entryCount) && entryCount > nextOffset
      ? `${entryCount - nextOffset} more ${entryCount - nextOffset === 1 ? "entry" : "entries"}. `
      : "";

  return `[${label}Use ${oneLine(result.continuationLocator)} to continue]`;
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value !== "";
}

function oneLine(value: string): string {
  return value.replaceAll(/[\r\n\u2028\u2029]+/gu, " ");
}
