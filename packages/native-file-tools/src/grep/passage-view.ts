import {
  isNumber,
  isRecord,
  isString,
  type UnknownRecord,
} from "@workspace/runtime-safety";

import { isNonEmptyString } from "../model-text";
import { parsePassageLocator } from "./locator";

/** One stored passage, as the page's `results` list carries it. */
export interface PassageView {
  /** The file's locator without its line range. */
  readonly file: string;
  readonly locator: string;
  /** The one-based start line of the passage. */
  readonly startLine: number;
  readonly content: string;
  readonly matches: ReadonlyArray<number>;
  /** The inline bound cut the passage, and the artifact holds the rest. */
  readonly cut: boolean;
  /** The passage is its file's twentieth: the file holds more after it. */
  readonly truncated: boolean;
  readonly header?: { readonly role: string; readonly timestamp: string };
  readonly item?: {
    readonly locator: string;
    readonly kind: "chat" | "artifact";
    readonly title?: string;
  };
}

export function passageOf(value: unknown): PassageView | undefined {
  if (!isRecord(value)) return undefined;
  const { locator, content, matches, cut, truncated } = value;

  if (!isNonEmptyString(locator) || !isString(content)) return undefined;
  const parsed = parsePassageLocator(locator);

  return {
    locator,
    file: parsed?.file ?? locator,
    // A locator with no readable start line opens its own run, as a malformed
    // entry should.
    startLine: parsed?.startLine ?? 0,
    content,
    matches: Array.isArray(matches)
      ? matches.filter((line): line is number => isNumber(line))
      : [],
    cut: cut === true,
    ...passageHeaderOf(value),
    ...passageItemOf(value),
    truncated: truncated === true,
  };
}

/** The Chat message header a stored passage carries, when well formed. */
function passageHeaderOf(
  passage: UnknownRecord,
): Pick<PassageView, "header"> | undefined {
  const { header } = passage;

  if (
    !isRecord(header) ||
    !isString(header.role) ||
    !isString(header.timestamp)
  )
    return undefined;

  return { header: { role: header.role, timestamp: header.timestamp } };
}

/** The non-file corpus item a stored passage belongs to, when well formed. */
function passageItemOf(
  passage: UnknownRecord,
): Pick<PassageView, "item"> | undefined {
  const { item } = passage;

  if (
    !isRecord(item) ||
    !isString(item.locator) ||
    (item.kind !== "chat" && item.kind !== "artifact")
  )
    return undefined;

  return {
    item: {
      locator: item.locator,
      kind: item.kind,
      ...(isString(item.title) && { title: item.title }),
    },
  };
}

/** The passages a stored page lists, in page order, skipping malformed ones. */
export function passagesOf(value: unknown): Array<PassageView> {
  if (!Array.isArray(value)) return [];
  const passages: Array<PassageView> = [];

  for (const entry of value) {
    const passage = passageOf(entry);

    if (passage !== undefined) passages.push(passage);
  }

  return passages;
}
