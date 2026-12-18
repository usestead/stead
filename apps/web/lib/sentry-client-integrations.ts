// The browser integrations of `sentry.client.config.ts`. Replay records the
// document URL as the navigation entry that the browser holds, and that entry
// keeps the callback page's query (an authorization code, a state, an iss)
// after `history.replaceState`. Stopping a replay that has already started is
// too late, so the callback page never installs the integration.

import * as Sentry from "@sentry/nextjs";

import { MCP_OAUTH_CALLBACK_PATH } from "@/lib/services/mcp-oauth/callback-route";

type ClientIntegration =
  | ReturnType<typeof Sentry.replayIntegration>
  | ReturnType<typeof Sentry.consoleLoggingIntegration>;

export function clientIntegrations(pathname: string): Array<ClientIntegration> {
  return [
    ...(pathname === MCP_OAUTH_CALLBACK_PATH
      ? []
      : [Sentry.replayIntegration()]),
    Sentry.consoleLoggingIntegration({ levels: ["log", "error", "warn"] }),
  ];
}
