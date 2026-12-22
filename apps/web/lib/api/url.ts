// Dependency-free on purpose: `instrumentation-client.ts` runs on every page
// before anything else, so whatever this module imports joins the first chunk.

const DEV_API_PORT = "3001";

/**
 * In development without NEXT_PUBLIC_API_URL, the API is assumed on the same
 * host as the page: a browser that opened the app at a LAN or Tailscale
 * address reaches the API there too, and the session cookie stays on the
 * host the page was served from. The server side uses localhost.
 */
function defaultDevApiUrl(hostname: string | undefined): string {
  const host =
    hostname ??
    (typeof window === "undefined" ? "localhost" : window.location.hostname);

  return `http://${host}:${DEV_API_PORT}`;
}

/**
 * `hostname` is the host the browser opened the app at, for a server-side
 * caller that answers that browser, such as the proxy that sets a page's
 * Content-Security-Policy.
 */
export function getApiUrl(hostname?: string): string {
  const configured = process.env.NEXT_PUBLIC_API_URL?.trim();

  const apiUrl =
    configured ||
    (process.env.NODE_ENV !== "production"
      ? defaultDevApiUrl(hostname)
      : undefined);

  if (!apiUrl) {
    throw new Error("NEXT_PUBLIC_API_URL is required");
  }

  return apiUrl.replace(/\/+$/, "");
}

/** Resolve an API-relative path for the explicit stream transports. */
export function buildApiUrl(path: string): string {
  const normalizedPath = path.startsWith("/") ? path.slice(1) : path;

  return `${getApiUrl()}/${normalizedPath}`;
}
