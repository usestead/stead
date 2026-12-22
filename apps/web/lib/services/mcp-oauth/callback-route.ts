/** The page an MCP authorization server sends the browser back to. */
export const MCP_OAUTH_CALLBACK_PATH = "/oauth/mcp/callback";

/**
 * The bare callback, or the callback with one issuer segment: the unpadded
 * base64url SHA-256 of an issuer, 43 characters. No other path below it is
 * the callback.
 */
const CALLBACK_PATH_PATTERN = /^\/oauth\/mcp\/callback(?:\/([\w-]{43}))?$/;

/** `undefined` for a path that is not the callback; else its issuer segment, if any. */
export function readCallbackPath(
  pathname: string,
): { segment?: string } | undefined {
  const match = CALLBACK_PATH_PATTERN.exec(pathname);

  if (match === null) return undefined;

  return match[1] === undefined ? {} : { segment: match[1] };
}

export function isMcpOAuthCallbackPath(pathname: string): boolean {
  return readCallbackPath(pathname) !== undefined;
}

// Next's hydration needs inline scripts, so `script-src` keeps
// 'unsafe-inline' (a nonce would force dynamic rendering through the proxy);
// the page renders no callback value into HTML, and no origin but its own may
// supply a script. `next dev` also needs 'unsafe-eval'; this policy is for the
// production build. The page may connect to the API origin only: it sends the
// callback of an owner login there, and nowhere else.
export function mcpOAuthCallbackHeaders(apiOrigin: string) {
  return {
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": [
      "default-src 'none'",
      "script-src 'self' 'unsafe-inline'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data:",
      "font-src 'self'",
      `connect-src 'self' ${apiOrigin}`,
      "base-uri 'none'",
      "form-action 'none'",
      "frame-ancestors 'none'",
    ].join("; "),
  };
}
