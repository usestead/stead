import * as Sentry from "@sentry/nextjs";
import type { ErrorEvent, Event } from "@sentry/nextjs";
import { afterEach, describe, expect, it } from "vitest";

import {
  callbackPrivacyOptions,
  dropCallbackTransaction,
  sampleTraces,
  scrubBreadcrumb,
  scrubErrorEvent,
} from "./sentry-callback-privacy";

const CODE = "c0de-secret";
const STATE = "i.st4te-secret";
const ISS = "https://iss-secret.example";
const QUERY = `?code=${CODE}&state=${STATE}&iss=${encodeURIComponent(ISS)}`;
const URL_WITH_QUERY = `https://stead.example/oauth/mcp/callback${QUERY}`;

function holdsSecret(text: string): boolean {
  return [CODE, STATE, "iss-secret"].some((secret) => text.includes(secret));
}

function mustScrubEvent(event: ErrorEvent): ErrorEvent {
  const scrubbed = scrubErrorEvent(event);

  if (scrubbed === null) throw new Error("event was dropped");

  return scrubbed;
}

function withCircularProperty<T extends object>(value: T, key: string): T {
  Object.defineProperty(value, key, { value, enumerable: true });

  return value;
}

describe("scrubErrorEvent", () => {
  it("strips the query from every URL and from query_string", () => {
    const event = mustScrubEvent({
      type: undefined,
      message: `Failed at ${URL_WITH_QUERY}#frag`,
      request: {
        url: URL_WITH_QUERY,
        query_string: `code=${CODE}&state=${STATE}`,
        headers: { Referer: URL_WITH_QUERY },
      },
      breadcrumbs: [{ category: "navigation", data: { to: URL_WITH_QUERY } }],
    });

    expect(holdsSecret(JSON.stringify(event))).toBe(false);
    expect(event.request?.url).toBe("https://stead.example/oauth/mcp/callback");
    expect(event.request).not.toHaveProperty("query_string");
  });

  it("keeps another page's URL and query intact", () => {
    const url = "https://stead.example/chat/1?tab=files";

    const event = mustScrubEvent({
      type: undefined,
      request: { url, query_string: "tab=files" },
    });

    expect(event.request).toStrictEqual({ url, query_string: "tab=files" });
  });

  it("scrubs an event that holds a circular value", () => {
    const page = withCircularProperty({ url: URL_WITH_QUERY }, "self");

    const event = mustScrubEvent({
      type: undefined,
      extra: { page },
    });

    expect(holdsSecret(JSON.stringify(event))).toBe(false);
    expect(event.extra).toStrictEqual({
      page: {
        url: "https://stead.example/oauth/mcp/callback",
        self: "[Circular]",
      },
    });
  });

  it("drops an event that cannot be inspected", () => {
    const event = {
      type: undefined,
      extra: {
        get broken() {
          throw new Error("boom");
        },
      },
    };

    expect(scrubErrorEvent(event)).toBeNull();
  });
});

describe("scrubBreadcrumb", () => {
  it("strips the query from a navigation or fetch breadcrumb", () => {
    const breadcrumb = scrubBreadcrumb({
      category: "xhr",
      data: { url: URL_WITH_QUERY, from: `/oauth/mcp/callback${QUERY}` },
    });

    expect(holdsSecret(JSON.stringify(breadcrumb))).toBe(false);
    expect(breadcrumb?.data).toStrictEqual({
      url: "https://stead.example/oauth/mcp/callback",
      from: "/oauth/mcp/callback",
    });
  });
});

describe("the callback of an issuer", () => {
  const SEGMENT = "ZE2J8ayaFIfCkeB3Lk-qemb1r9-rp1zMy8gyNIm2Xq0";
  const SEGMENT_URL = `https://stead.example/oauth/mcp/callback/${SEGMENT}`;

  it("strips the query and keeps the segment", () => {
    const event = mustScrubEvent({
      type: undefined,
      message: `Failed at ${SEGMENT_URL}${QUERY}`,
      request: { url: `${SEGMENT_URL}${QUERY}`, query_string: QUERY.slice(1) },
    });

    const breadcrumb = scrubBreadcrumb({
      category: "navigation",
      data: { to: `/oauth/mcp/callback/${SEGMENT}${QUERY}#frag` },
    });

    expect(holdsSecret(JSON.stringify([event, breadcrumb]))).toBe(false);
    expect(event.request?.url).toBe(SEGMENT_URL);
    expect(event.request).not.toHaveProperty("query_string");
    expect(breadcrumb?.data).toStrictEqual({
      to: `/oauth/mcp/callback/${SEGMENT}`,
    });
  });

  it("is not traced", () => {
    expect(sampleTraces({ name: `GET /oauth/mcp/callback/${SEGMENT}` })).toBe(
      0,
    );
  });
});

describe("scrubBreadcrumb on another page", () => {
  it("returns a breadcrumb that holds an Error argument as it came", () => {
    const breadcrumb = {
      category: "console",
      data: { arguments: [new Error("boom")] },
    };

    expect(scrubBreadcrumb(breadcrumb)).toBe(breadcrumb);
  });

  it("drops a breadcrumb that cannot be serialized", () => {
    expect(
      scrubBreadcrumb({ category: "console", data: { arguments: [1n] } }),
    ).toBeNull();
  });

  it("keeps a circular breadcrumb that does not name the callback", () => {
    const circular: Array<unknown> = [];
    circular.push(circular);

    const breadcrumb = {
      category: "console",
      data: { arguments: [circular] },
    };

    expect(scrubBreadcrumb(breadcrumb)).toBe(breadcrumb);
  });

  it("scrubs a circular breadcrumb that names the callback", () => {
    const args: Array<unknown> = [URL_WITH_QUERY];
    args.push(args);

    const breadcrumb = scrubBreadcrumb({
      category: "console",
      data: { arguments: args },
    });

    expect(breadcrumb).not.toBeNull();
    expect(holdsSecret(JSON.stringify(breadcrumb))).toBe(false);
    expect(breadcrumb?.data).toStrictEqual({
      arguments: ["https://stead.example/oauth/mcp/callback", "[Circular]"],
    });
  });
});

describe("traces", () => {
  it("does not sample the callback route and samples other routes", () => {
    expect(sampleTraces({ name: "/oauth/mcp/callback" })).toBe(0);
    expect(sampleTraces({ name: "GET /oauth/mcp/callback" })).toBe(0);
    expect(sampleTraces({ name: "/chat/[id]" })).toBe(1);
  });

  it("drops a transaction that names the callback and keeps another", () => {
    const callback = {
      type: "transaction" as const,
      transaction: "/oauth/mcp/callback",
      request: { url: URL_WITH_QUERY },
      spans: [],
    };

    const other = { type: "transaction" as const, transaction: "/", spans: [] };

    expect(dropCallbackTransaction(callback)).toBeNull();
    expect(dropCallbackTransaction(other)).toBe(other);
  });

  it("keeps a transaction that holds a circular value", () => {
    const timer = withCircularProperty({}, "_idleNext");

    const transaction = {
      type: "transaction" as const,
      transaction: "/chat/[id]",
      spans: [],
      contexts: { runtime: { timer } },
    };

    expect(dropCallbackTransaction(transaction)).toBe(transaction);
  });

  it("drops a callback transaction that holds a circular value", () => {
    const timer = withCircularProperty({ url: URL_WITH_QUERY }, "_idleNext");

    const transaction = {
      type: "transaction" as const,
      transaction: "/",
      spans: [],
      contexts: { runtime: { timer } },
    };

    expect(dropCallbackTransaction(transaction)).toBeNull();
  });

  it("drops a transaction that cannot be inspected", () => {
    const transaction: Event = {
      type: "transaction",
      transaction: "/",
      spans: [],
    };

    Object.defineProperty(transaction, "timer", {
      enumerable: true,
      get() {
        throw new Error("boom");
      },
    });

    expect(dropCallbackTransaction(transaction)).toBeNull();
  });
});

describe("callbackPrivacyOptions", () => {
  it("wires a breadcrumb hook that scrubs the callback query", () => {
    const breadcrumb = callbackPrivacyOptions.beforeBreadcrumb({
      category: "navigation",
      data: { to: URL_WITH_QUERY },
    });

    expect(holdsSecret(JSON.stringify(breadcrumb))).toBe(false);
  });
});

describe("through the Sentry SDK", () => {
  afterEach(async () => {
    await Sentry.close();
  });

  it("sends no payload that holds the code, the state or the iss", async () => {
    const payloads: Array<string> = [];

    const transport: NonNullable<Sentry.NodeOptions["transport"]> = () => ({
      send: async (envelope) => {
        payloads.push(JSON.stringify(envelope));

        return {};
      },
      flush: async () => true,
    });

    Sentry.init({
      dsn: "https://public@sentry.example/1",
      ...callbackPrivacyOptions,
      tracesSampler: undefined,
      tracesSampleRate: 1,
      integrations: [],
      defaultIntegrations: false,
      transport,
    });

    Sentry.addBreadcrumb({
      category: "navigation",
      data: { from: "/", to: `/oauth/mcp/callback${QUERY}` },
    });
    Sentry.captureException(new Error(`boom at ${URL_WITH_QUERY}`), {
      contexts: { page: { href: URL_WITH_QUERY } },
    });
    Sentry.startSpan(
      {
        name: "/oauth/mcp/callback",
        op: "pageload",
        attributes: { "url.full": URL_WITH_QUERY },
      },
      () => {},
    );
    await Sentry.flush(2000);

    expect(payloads.length).toBeGreaterThan(0);
    expect(payloads.some((payload) => payload.includes('"type":"event"'))).toBe(
      true,
    );
    expect(payloads.filter(holdsSecret)).toStrictEqual([]);
    expect(
      payloads.some((payload) => payload.includes('"type":"transaction"')),
    ).toBe(false);
  });
});
