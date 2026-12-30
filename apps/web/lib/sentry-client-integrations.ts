// The browser integrations of `sentry.client.config.ts`. Replay records the
// document URL as the navigation entry that the browser holds, and that entry
// keeps the callback page's query (an authorization code, a state, an iss)
// after `history.replaceState`. Stopping a replay that has already started is
// too late, so the callback page never installs the integration.

import * as Sentry from "@sentry/nextjs";

import { isMcpOAuthCallbackPath } from "@/lib/services/mcp-oauth/callback-route";

// The transcript is left out of replays: Replay copies every element it records
// and keeps a buffer on every page, sampled or not, so a long Chat paid for its
// transcript twice. Replay masks all text, so little is lost.
const REPLAY_OPTIONS = { block: ['[role="log"]'] };

type ClientIntegration =
  | ReturnType<typeof Sentry.replayIntegration>
  | ReturnType<typeof Sentry.consoleLoggingIntegration>;

export function clientIntegrations(pathname: string): Array<ClientIntegration> {
  return [
    ...(isMcpOAuthCallbackPath(pathname)
      ? []
      : [Sentry.replayIntegration(REPLAY_OPTIONS)]),
    Sentry.consoleLoggingIntegration({ levels: ["log", "error", "warn"] }),
  ];
}
