import { NextRequest, NextResponse } from "next/server";

import { getApiUrl } from "@/lib/api/url";
import {
  isMcpOAuthCallbackPath,
  mcpOAuthCallbackHeaders,
} from "@/lib/services/mcp-oauth/callback-route";
import {
  passwordDiscoveryPath,
  passwordPath,
  passwordProbePath,
} from "@/lib/services/auth/password-path";

const SESSION_COOKIE_NAME = "stead_session";

export function proxy(req: NextRequest) {
  const { nextUrl } = req;

  if (nextUrl.pathname === passwordDiscoveryPath) {
    return new NextResponse(null, {
      status: 302,
      headers: { Location: new URL(passwordPath, nextUrl).href },
    });
  }

  if (nextUrl.pathname === passwordProbePath) {
    return new NextResponse(null, { status: 404 });
  }

  // The MCP OAuth callback: the authorization server sends the browser here,
  // signed in or not. A redirect to /login would carry the code and state in
  // its callbackUrl, so the page is exempt and keeps its input private through
  // headers instead. Each issuer segment below it is the same page.
  if (isMcpOAuthCallbackPath(nextUrl.pathname)) {
    const response = NextResponse.next();

    const headers = mcpOAuthCallbackHeaders(
      new URL(getApiUrl(nextUrl.hostname)).origin,
    );

    for (const [name, value] of Object.entries(headers)) {
      response.headers.set(name, value);
    }

    return response;
  }

  const hasSessionCookie = req.cookies.has(SESSION_COOKIE_NAME);
  const isAuthRoute = ["/login", "/register"].includes(nextUrl.pathname);

  // Public read-only chat shares: reachable without a session (the api's
  // @Public /shared route + runAsPublic RLS is the data boundary). Matches
  // ONLY the single-segment /shared/:id page — a broad prefix check would
  // silently make any future route added under /shared/* public too.
  const isPublicShare = /^\/shared\/[^/]+$/.test(nextUrl.pathname);

  // Auth routes stay reachable regardless of cookie presence. We must NOT bounce
  // /login → / on cookie presence: a revoked/expired session leaves the httpOnly
  // cookie in place (JS/middleware can't clear it), so on a 401 the client redirects
  // to /login and a presence-only bounce would loop / ⇄ /login, trapping the user.
  // Redirecting an already-authenticated user away from /login is a UX nicety the
  // presence gate can't do safely; the login flow handles a valid session on submit.
  if (isAuthRoute || isPublicShare) {
    return NextResponse.next();
  }

  if (!hasSessionCookie) {
    let callbackUrl = nextUrl.pathname;

    if (nextUrl.search) {
      callbackUrl += nextUrl.search;
    }

    const encodedCallbackUrl = encodeURIComponent(callbackUrl);

    return NextResponse.redirect(
      new URL(`/login?callbackUrl=${encodedCallbackUrl}`, nextUrl),
    );
  }

  return NextResponse.next();
}

// UX-only cookie presence gate. apps/api SessionAuthGuard is the data boundary.
// Page-only: exclude api/trpc, static/_next, and Sentry's tunnel route
// (`tunnelRoute` in next.config.mjs) so non-page requests are never redirected
// to /login. Proxy always runs on the Node.js runtime (Next 16), so the former
// `runtime` option is gone.
export const config = {
  // oxlint-disable-next-line unicorn/prefer-string-raw -- Next statically parses this export and rejects tagged templates.
  matcher: ["/((?!api|trpc|_next|monitoring|.+\\.[\\w]+$).*)", "/"],
};
