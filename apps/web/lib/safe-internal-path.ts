import type { Route } from "next";

// Any fixed origin works: the value only has to differ from every origin an
// attacker could name, and the check compares against it, not the page's own.
const BASE = "http://internal.invalid";

/**
 * Resolves a post-login `callbackUrl` the way the browser will, and returns it
 * as a same-origin path ("/" otherwise). Checking the raw string's prefix is not
 * enough: the URL parser strips tab and newline and reads "\" as "/", so
 * "/\t/evil.example" navigates to another site.
 */
export function safeInternalPath(raw: string | null): Route {
  if (!raw) {
    return "/";
  }

  let url: URL;

  try {
    url = new URL(raw, BASE);
  } catch {
    return "/";
  }

  if (url.origin !== BASE) {
    return "/";
  }

  // SAFETY: the resolved URL has this module's own origin, so
  // pathname + search + hash is a same-origin path, which is what `Route`
  // (typedRoutes) requires.
  return `${url.pathname}${url.search}${url.hash}` as Route;
}
