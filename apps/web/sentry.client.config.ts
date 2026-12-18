// Sentry's browser configuration. `instrumentation-client.ts` imports this
// module after the page has loaded, and only when a DSN is configured.
// https://docs.sentry.io/platforms/javascript/guides/nextjs/

import * as Sentry from "@sentry/nextjs";

import { getApiUrl } from "@/lib/api/url";
import { callbackPrivacyOptions } from "@/lib/sentry-callback-privacy";
import { MCP_OAUTH_CALLBACK_PATH } from "@/lib/services/mcp-oauth/callback-route";

Sentry.init({
  // Unset disables reporting.
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  // The deployment names itself; a production build (`next build`, E2E,
  // worktrees) is not a production deployment, so NODE_ENV is not used.
  environment: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT || "local",

  // Add optional integrations for additional features
  integrations: [
    Sentry.replayIntegration(),
    Sentry.consoleLoggingIntegration({ levels: ["log", "error", "warn"] }),
  ],

  // The callback page's query holds an authorization code: its URLs are
  // scrubbed, its traces dropped, and Replay stopped below.
  ...callbackPrivacyOptions,
  // The API is another origin, so its requests carry the browser's trace
  // headers only when listed here; the API continues that trace.
  tracePropagationTargets: [getApiUrl()],

  // Define how likely Replay events are sampled.
  // This sets the sample rate to be 10%. You may want this to be 100% while
  // in development and sample at a lower rate in production
  replaysSessionSampleRate: 0.1,

  // Define how likely Replay events are sampled when an error occurs.
  replaysOnErrorSampleRate: 1.0,

  // Setting this option to true will print useful information to the console while you're setting up Sentry.
  debug: false,
});

// A replay of the callback page would record its completion value.
if (window.location.pathname === MCP_OAUTH_CALLBACK_PATH) {
  void Sentry.getReplay()?.stop();
}

export const { captureException, captureRouterTransitionStart } = Sentry;
