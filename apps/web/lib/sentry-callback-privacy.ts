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

function holdsCallbackPath(event: Event): boolean {
  return JSON.stringify(event).includes(MCP_OAUTH_CALLBACK_PATH);
}

// An event is plain JSON, so a round trip through its text finds every URL
// field, whatever its name or depth.
function scrubCallbackUrls<T extends Event | Breadcrumb>(value: T): T {
  return JSON.parse(JSON.stringify(value).replaceAll(CALLBACK_URL, "$1"));
}

export function scrubErrorEvent(event: ErrorEvent): ErrorEvent {
  const scrubbed = scrubCallbackUrls(event);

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
  let text: string;

  try {
    text = JSON.stringify(breadcrumb);
  } catch {
    return null;
  }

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
