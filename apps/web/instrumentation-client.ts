// Runs on every page before React hydrates, so it stays tiny: the Sentry SDK
// (about 150 KB compressed, with Replay) is imported after the page has
// loaded, and not at all without a DSN. Errors raised before then are kept
// and reported once the SDK is ready.

import { SENTRY_ENABLED } from "@/lib/sentry-enabled";

type SentryClient = typeof import("./sentry.client.config");

let sentry: SentryClient | undefined;
const earlyErrors: Array<unknown> = [];

if (SENTRY_ENABLED) {
  // A cross-origin or ResizeObserver error carries no error object, only its
  // message.
  const keepError = (event: ErrorEvent) =>
    earlyErrors.push(event.error ?? event.message);

  const keepRejection = (event: PromiseRejectionEvent) =>
    earlyErrors.push(event.reason);

  window.addEventListener("error", keepError);
  window.addEventListener("unhandledrejection", keepRejection);

  const release = () => {
    window.removeEventListener("error", keepError);
    window.removeEventListener("unhandledrejection", keepRejection);
    earlyErrors.length = 0;
  };

  // The SDK installs its own handlers during init. A failed import (a
  // deploy that replaced the chunk, a dropped connection) leaves this page
  // unreported, as without a DSN; the next page load tries again.
  const load = () =>
    void import("./sentry.client.config").then((client) => {
      sentry = client;

      for (const error of earlyErrors) client.captureException(error);

      release();
    }, release);

  if (document.readyState === "complete") load();
  else window.addEventListener("load", load, { once: true });
}

export function onRouterTransitionStart(href: string, navigationType: string) {
  sentry?.captureRouterTransitionStart(href, navigationType);
}
