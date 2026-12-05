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

  const path = `${url.pathname}${url.search}${url.hash}`;

  // Dot segments normalize away, so "/.//evil.example" resolves to the path
  // "//evil.example", which the browser reads as another host. A resolved path
  // that starts with "//" names an authority, so it is never internal, even
  // when that authority is BASE's own host.
  if (url.origin !== BASE || path.startsWith("//")) {
    return "/";
  }

  // SAFETY: the path has this module's origin and names no authority, so it is
  // a same-origin path, which is what `Route` (typedRoutes) requires.
  return path as Route;
}
