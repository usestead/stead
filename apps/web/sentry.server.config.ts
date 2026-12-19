// This file configures the initialization of Sentry on the server.
// The config you add here will be used whenever the server handles a request.
// https://docs.sentry.io/platforms/javascript/guides/nextjs/

import * as Sentry from "@sentry/nextjs";

import { callbackPrivacyOptions } from "@/lib/sentry-callback-privacy";

Sentry.init({
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  // See sentry.client.config.ts.
  environment: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT || "local",

  // Drops the MCP OAuth callback (its query holds an authorization code) from
  // traces and scrubs it from events; everything else is fully sampled.
  ...callbackPrivacyOptions,

  integrations: [
    Sentry.vercelAIIntegration(),
    Sentry.consoleLoggingIntegration({ levels: ["log", "error", "warn"] }),
  ],

  // Setting this option to true will print useful information to the console while you're setting up Sentry.
  debug: false,
});
