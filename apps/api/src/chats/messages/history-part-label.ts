/**
 * The owner history's view of a stored part (`owner-chat-history`): a large
 * tool call becomes a label with short previews, and a context item loses its
 * model-facing text. `ChatMessageBodiesService` returns what is left out.
 *
 * The previews are generic on purpose. They keep the shape of the input, so a
 * client builds the same one-line summary from a label as from the full part,
 * and no tool needs an entry here.
 */

import {
  cutStringAtCodePointBoundary,
  isBoolean,
  isNumber,
  isRecord,
  isString,
  type UnknownRecord,
} from '@workspace/runtime-safety';

import { mapStoredParts } from '../retained-media-egress';
import { TOOL_PART_PREFIX } from '../tool-observation-part';

/** A tool call whose input, output, and error text are larger is a label. */
export const TOOL_BODY_INLINE_BYTES = 1024;

/** The most that the previews of one label can hold together. */
export const TOOL_PREVIEW_BYTES = 4096;

const PREVIEW_STRING_LENGTH = 200;
const PREVIEW_ARRAY_LENGTH = 8;

const DATA_CONTEXT_PART = 'data-context';

/** A cut-down JSON value. */
type Preview =
  | string
  | number
  | boolean
  | null
  | Array<Preview>
  | { [key: string]: Preview };

type ToolBody = { input?: unknown; output?: unknown; errorText?: unknown };

type ToolPreviews = {
  input?: Preview;
  output?: Preview;
  errorText?: string;
};

/**
 * The stored parts as the owner history returns them. Pure: an array or a part
 * that changes nothing comes back by identity.
 */
export function toHistoryParts(parts: Array<unknown>): Array<unknown> {
  return mapStoredParts(parts, (part) => {
    const type = part['type'];

    if (type === DATA_CONTEXT_PART) return withoutContextText(part);

    return isString(type) && type.startsWith(TOOL_PART_PREFIX)
      ? toToolLabel(part)
      : part;
  });
}

/** A context item without the text that only the model reads. */
function withoutContextText(part: UnknownRecord): UnknownRecord {
  const data = part['data'];

  if (!isRecord(data) || !Object.hasOwn(data, 'text')) return part;
  const rest = { ...data };
  delete rest['text'];

  return { ...part, data: rest };
}

function toToolLabel(part: UnknownRecord): UnknownRecord {
  const { input, output, errorText, ...rest } = part;

  if (serializedBytes({ input, output, errorText }) <= TOOL_BODY_INLINE_BYTES) {
    return part;
  }

  return {
    ...rest,
    ...boundedPreviews({ input, output, errorText }),
    bodyDeferred: true,
  };
}

/**
 * The previews of one call within their common limit. Nested input goes first
 * and the scalars of the output last, so a closed row keeps its command and its
 * exit code for as long as anything fits.
 */
function boundedPreviews(body: ToolBody): ToolPreviews {
  const previews: ToolPreviews = {
    input: inputPreview(body.input),
    output: outputPreview(body.output, true),
    errorText: isString(body.errorText) ? cut(body.errorText) : undefined,
  };

  const reductions: ReadonlyArray<() => ToolPreviews> = [
    () => ({ input: withoutNested(previews.input) }),
    () => ({ output: outputPreview(body.output, false) }),
    () => ({ input: undefined }),
    () => ({ output: undefined }),
  ];

  for (const reduce of reductions) {
    if (serializedBytes(previews) <= TOOL_PREVIEW_BYTES) break;
    Object.assign(previews, reduce());
  }

  return definedMembers(previews);
}

/** The input in its own shape, with short strings and short arrays. */
function inputPreview(value: unknown): Preview | undefined {
  if (Array.isArray(value)) {
    return value
      .slice(0, PREVIEW_ARRAY_LENGTH)
      .map((item) => inputPreview(item) ?? null);
  }

  return isRecord(value)
    ? previewMembers(value, inputPreview)
    : scalarPreview(value);
}

/** A text output cut short, or the top-level scalars of an object output. */
function outputPreview(
  value: unknown,
  withStrings: boolean,
): Preview | undefined {
  if (isString(value)) return withStrings ? cut(value) : undefined;

  return isRecord(value)
    ? previewMembers(value, withStrings ? scalarPreview : numericPreview)
    : undefined;
}

/** An input preview without its members that are objects or arrays. */
function withoutNested(preview: Preview | undefined): Preview | undefined {
  if (Array.isArray(preview)) return undefined;

  return isRecord(preview) ? previewMembers(preview, scalarPreview) : preview;
}

/** An object of the members that have a preview. */
function previewMembers(
  value: UnknownRecord,
  // eslint-disable-next-line anti-slop/no-unknown-parameters -- a member of a stored JSON object is untyped, and each preview function parses it.
  preview: (member: unknown) => Preview | undefined,
): Preview {
  const members: { [key: string]: Preview } = {};

  for (const [key, member] of Object.entries(value)) {
    const kept = preview(member);

    if (kept !== undefined) members[key] = kept;
  }

  return members;
}

/** A number, a boolean, or null, which stay when the strings go. */
function numericPreview(value: unknown): Preview | undefined {
  if (isString(value)) return undefined;

  return scalarPreview(value);
}

/** A string cut short, or a number, a boolean, or null as it is. */
function scalarPreview(value: unknown): Preview | undefined {
  if (isString(value)) return cut(value);

  return isNumber(value) || isBoolean(value) || value === null
    ? value
    : undefined;
}

function cut(text: string): string {
  return cutStringAtCodePointBoundary(text, PREVIEW_STRING_LENGTH);
}

function serializedBytes(value: ToolBody): number {
  return Buffer.byteLength(JSON.stringify(value));
}

function definedMembers(value: ToolPreviews): ToolPreviews {
  return {
    ...(value.input !== undefined && { input: value.input }),
    ...(value.output !== undefined && { output: value.output }),
    ...(value.errorText !== undefined && { errorText: value.errorText }),
  };
}
