/**
 * The single strip that keeps opaque provider metadata on the server (design
 * A7, `reasoning-output`), and a refused call's SDK-only fields with it (design
 * D3, proposal A8). Stored text, reasoning, and tool parts keep the metadata
 * their adapter attached, because replay sends it back to the provider; no
 * client receives it. The owner's chat history response, deliveries, and run
 * event stream apply these strips; exports, public shares, search, logs, and
 * telemetry read only text or typed fields and never reach the metadata.
 *
 * Both functions are pure: an object (or array) is copied only when it
 * actually carries the metadata, and an untouched value comes back by
 * identity.
 */

import { isString, type UnknownRecord } from '@workspace/runtime-safety';

import { mapStoredParts, withoutPayloadParts } from './retained-media-egress';
import { TOOL_PART_PREFIX } from './tool-observation-part';

/** The part types besides tool parts that carry provider metadata. */
const TEXT_PART = 'text';
const REASONING_PART = 'reasoning';

/** The opaque provider metadata field this strip removes. */
const METADATA_KEY = 'providerMetadata';

/** The model-only refusal fields this strip removes (design D3, A8). */
const SDK_REFUSAL_KEY = 'sdkRefusal';

/** The adapter part id a `model.delta` carries for the server's rebuild. */
const PART_ID_KEY = 'partId';

/**
 * The stored parts without their opaque provider metadata, and without a
 * refused call's SDK-only fields. Everything else — the text, the result, the
 * order — is untouched.
 *
 * @param parts - Stored message parts, as read from `messages.parts`
 * @returns The same array when no part carries the metadata
 */
export function withoutProviderMetadata(parts: Array<unknown>): Array<unknown> {
  return mapStoredParts(parts, stripPartMetadata);
}

/**
 * A stored run event's payload without the metadata this strip removes: the
 * payload's own field on a `model.delta`, `reasoning.delta`, or
 * `tool.requested` (and the adapter part id on a `model.delta`, which names the
 * Responses item the metadata came from), the refusal fields on a
 * `tool.completed`, and — for `run.continued` and `run.suspended`, which carry
 * kept parts verbatim — the metadata of those parts.
 *
 * @param eventType - The stored event's type
 * @param payload - The stored payload, as read from `run_events.payload`
 * @returns The same payload when it carries none of that metadata
 */
export function withoutProviderMetadataPayload(
  eventType: string,
  payload: UnknownRecord,
): UnknownRecord {
  return withoutPayloadParts(
    eventType,
    payload,
    (value) => stripPayloadMetadata(eventType, value),
    stripPartMetadata,
  );
}

/** The owner's view of a payload that carries metadata or refusal fields itself. */
function stripPayloadMetadata(
  eventType: string,
  payload: UnknownRecord,
): UnknownRecord {
  const stripsPartId = eventType === 'model.delta';

  const stripsMetadata =
    stripsPartId ||
    eventType === 'reasoning.delta' ||
    eventType === 'tool.requested';

  const stripsRefusal = eventType === 'tool.completed';

  if (
    (!stripsMetadata && !stripsRefusal) ||
    (!Object.hasOwn(payload, METADATA_KEY) &&
      !Object.hasOwn(payload, SDK_REFUSAL_KEY) &&
      !(stripsPartId && Object.hasOwn(payload, PART_ID_KEY)))
  ) {
    return payload;
  }

  const stripped = { ...payload };
  delete stripped[METADATA_KEY];
  delete stripped[SDK_REFUSAL_KEY];

  if (stripsPartId) delete stripped[PART_ID_KEY];

  return stripped;
}

/**
 * One part without the metadata this strip removes. Returns the part itself
 * when it carries none of it: a text part's, a reasoning part's, or a tool
 * call's provider metadata, or a refused call's SDK-only fields.
 */
function stripPartMetadata(part: UnknownRecord): UnknownRecord {
  const type = part['type'];

  const stripsMetadata =
    Object.hasOwn(part, METADATA_KEY) &&
    isString(type) &&
    (type === TEXT_PART ||
      type === REASONING_PART ||
      type.startsWith(TOOL_PART_PREFIX));

  const stripsRefusal = Object.hasOwn(part, SDK_REFUSAL_KEY);

  if (!stripsMetadata && !stripsRefusal) return part;

  const stripped = { ...part };

  if (stripsMetadata) delete stripped[METADATA_KEY];
  delete stripped[SDK_REFUSAL_KEY];

  return stripped;
}
