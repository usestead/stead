// This file configures the initialization of Sentry for edge features (middleware, edge routes, and so on).
// The config you add here will be used whenever one of the edge features is loaded.
// Note that this config is unrelated to the Vercel Edge Runtime and is also required when running locally.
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
    Sentry.consoleLoggingIntegration({ levels: ["log", "error", "warn"] }),
  ],

  // Setting this option to true will print useful information to the console while you're setting up Sentry.
  debug: false,
});
