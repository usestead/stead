/** The page an MCP authorization server sends the browser back to. */
export const MCP_OAUTH_CALLBACK_PATH = "/oauth/mcp/callback";

// Next's hydration needs inline scripts, so `script-src` keeps
// 'unsafe-inline' (a nonce would force dynamic rendering through the proxy);
// the page renders no callback value into HTML, and no origin but its own may
// supply a script. `next dev` also needs 'unsafe-eval'; this policy is for the
// production build.
export const MCP_OAUTH_CALLBACK_HEADERS = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "Content-Security-Policy": [
    "default-src 'none'",
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join("; "),
} as const;
