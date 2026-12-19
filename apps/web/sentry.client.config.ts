// Sentry's browser configuration. `instrumentation-client.ts` imports this
// module after the page has loaded, and only when a DSN is configured.
// https://docs.sentry.io/platforms/javascript/guides/nextjs/

import * as Sentry from "@sentry/nextjs";

import { getApiUrl } from "@/lib/api/url";
import { callbackPrivacyOptions } from "@/lib/sentry-callback-privacy";
import { clientIntegrations } from "@/lib/sentry-client-integrations";

Sentry.init({
  // Unset disables reporting.
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  // The deployment names itself; a production build (`next build`, E2E,
  // worktrees) is not a production deployment, so NODE_ENV is not used.
  environment: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT || "local",

  // Add optional integrations for additional features. The callback page gets
  // no Replay: its query holds an authorization code.
  integrations: clientIntegrations(window.location.pathname),

  // The callback page's query holds an authorization code: its URLs are
  // scrubbed and its traces dropped.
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

export const { captureException, captureRouterTransitionStart } = Sentry;
