// Keeps the MCP OAuth callback's query (an authorization code and a state)
// out of everything Sentry sends. The three config files spread
// `callbackPrivacyOptions`, so the browser, Node and edge runtimes share one
// rule: a URL naming the callback loses its query and fragment, a trace of the
// route is not sampled and is dropped if one arrives anyway.

import type { Breadcrumb, ErrorEvent, Event } from "@sentry/nextjs";

import { MCP_OAUTH_CALLBACK_PATH } from "@/lib/services/mcp-oauth/callback-route";

// Matches in the JSON text of an event, so the URL ends at the closing quote
// or an escape and the text stays parseable. The path keeps what follows it,
// such as an issuer segment, and loses its query and fragment.
const CALLBACK_URL = new RegExp(
  `(${MCP_OAUTH_CALLBACK_PATH}[^\\s"'<>\\\\?#]*)(?:[?#][^\\s"'<>\\\\]*)?`,
  "g",
);

type ReplacerContainer =
  | ReadonlyArray<ReplacerValue>
  | { readonly [key: string]: ReplacerValue };

type ReplacerValue =
  | string
  | number
  | boolean
  | bigint
  | symbol
  | null
  | undefined
  | ReplacerContainer;

function isNonNullObject(value: ReplacerValue): value is ReplacerContainer {
  return typeof value === "object" && value !== null;
}

// Falls back to null for anything JSON cannot serialize, such as a throwing
// getter, so a Sentry hook never throws into the SDK's event pipeline.
function serialize(value: Event | Breadcrumb): string | null {
  const ancestors: Array<ReplacerValue> = [];

  try {
    return JSON.stringify(
      value,
      function (this: ReplacerValue, _key: string, item: ReplacerValue) {
        if (!isNonNullObject(item)) return item;

        // `this` is the holder of `item`; unwind to the holder's ancestors.
        while (ancestors.length > 0 && ancestors.at(-1) !== this) {
          ancestors.pop();
        }

        if (ancestors.includes(item)) return "[Circular]";

        ancestors.push(item);

        return item;
      },
    );
  } catch {
    return null;
  }
}

function holdsCallbackPath(event: Event): boolean {
  const text = serialize(event);

  // An event that cannot be inspected cannot be proven free of the callback.
  return text === null || text.includes(MCP_OAUTH_CALLBACK_PATH);
}

// An event is plain JSON, so a round trip through its text finds every URL
// field, whatever its name or depth.
function scrubCallbackUrls<T extends Event | Breadcrumb>(value: T): T | null {
  const text = serialize(value);

  if (text === null) return null;

  return JSON.parse(text.replaceAll(CALLBACK_URL, "$1"));
}

export function scrubErrorEvent(event: ErrorEvent): ErrorEvent | null {
  const scrubbed = scrubCallbackUrls(event);

  if (scrubbed === null) return null;

  // A server-side event keeps the query apart from the URL.
  if (
    event.request?.url?.includes(MCP_OAUTH_CALLBACK_PATH) &&
    scrubbed.request
  ) {
    delete scrubbed.request.query_string;
  }

  return scrubbed;
}

/** Spans carry URLs and queries in many attributes, so a trace that names the
 *  callback is dropped whole rather than scrubbed in part. */
export function dropCallbackTransaction<E extends Event>(event: E): E | null {
  return holdsCallbackPath(event) ? null : event;
}

/**
 * A console breadcrumb carries the raw arguments of the call, so the whole
 * text is searched. Only a breadcrumb that names the callback is rewritten:
 * another page's keeps its `Error` arguments, which a round trip would empty.
 * A breadcrumb that cannot be serialized cannot be checked, so it is dropped.
 */
export function scrubBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb | null {
  const text = serialize(breadcrumb);

  if (text === null) return null;

  if (!text.includes(MCP_OAUTH_CALLBACK_PATH)) return breadcrumb;

  return JSON.parse(text.replaceAll(CALLBACK_URL, "$1"));
}

/** The callback is never traced; everything else keeps full sampling. */
export function sampleTraces({ name }: { name: string }): number {
  return name.includes(MCP_OAUTH_CALLBACK_PATH) ? 0 : 1;
}

export const callbackPrivacyOptions = {
  beforeSend: scrubErrorEvent,
  beforeSendTransaction: dropCallbackTransaction,
  beforeBreadcrumb: scrubBreadcrumb,
  tracesSampler: sampleTraces,
};
