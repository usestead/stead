// Runs on every page before React hydrates, so it stays tiny: the Sentry SDK
// (about 150 KB compressed, with Replay) is imported after the page has
// loaded, and not at all without a DSN. Errors raised before then are kept
// and reported once the SDK is ready.

type SentryClient = typeof import("./sentry.client.config");

let sentry: SentryClient | undefined;
const earlyErrors: Array<unknown> = [];

if (process.env.NEXT_PUBLIC_SENTRY_DSN) {
  // A cross-origin or ResizeObserver error carries no error object, only its
  // message.
  const keepError = (event: ErrorEvent) =>
    earlyErrors.push(event.error ?? event.message);

  const keepRejection = (event: PromiseRejectionEvent) =>
    earlyErrors.push(event.reason);

  window.addEventListener("error", keepError);
  window.addEventListener("unhandledrejection", keepRejection);

  const load = () =>
    void import("./sentry.client.config").then((client) => {
      // The SDK installs its own handlers during init.
      window.removeEventListener("error", keepError);
      window.removeEventListener("unhandledrejection", keepRejection);
      sentry = client;

      for (const error of earlyErrors) client.captureException(error);
      earlyErrors.length = 0;
    });

  if (document.readyState === "complete") load();
  else window.addEventListener("load", load, { once: true });
}

export function onRouterTransitionStart(href: string, navigationType: string) {
  sentry?.captureRouterTransitionStart(href, navigationType);
}
