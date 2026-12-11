// Dependency-free on purpose: `instrumentation-client.ts` runs on every page
// before anything else, so whatever this module imports joins the first chunk.

const DEV_API_PORT = "3001";

/**
 * In development without NEXT_PUBLIC_API_URL, the API is assumed on the same
 * host as the page: a browser that opened the app at a LAN or Tailscale
 * address reaches the API there too, and the session cookie stays on the
 * host the page was served from. The server side uses localhost.
 */
function defaultDevApiUrl(): string {
  const hostname =
    typeof window === "undefined" ? "localhost" : window.location.hostname;

  return `http://${hostname}:${DEV_API_PORT}`;
}

export function getApiUrl(): string {
  const configured = process.env.NEXT_PUBLIC_API_URL?.trim();

  const apiUrl =
    configured ||
    (process.env.NODE_ENV !== "production" ? defaultDevApiUrl() : undefined);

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
