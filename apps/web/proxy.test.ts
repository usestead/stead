import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

import { proxy } from "./proxy";

const ORIGIN = "https://stead.example";

// The issuer segment of `https://auth.example`.
const SEGMENT = "ZE2J8ayaFIfCkeB3Lk-qemb1r9-rp1zMy8gyNIm2Xq0";

const CALLBACK =
  "/oauth/mcp/callback?code=c0de&state=i.st4te&iss=https%3A%2F%2Fas.example";

describe("proxy: MCP OAuth callback", () => {
  it("lets a signed-out visitor through without a redirect that carries the values", () => {
    const response = proxy(new NextRequest(new URL(CALLBACK, ORIGIN)));

    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("x-middleware-next")).toBe("1");
  });

  it("sends no-referrer, no-store and a CSP without a foreign script origin", () => {
    const response = proxy(new NextRequest(new URL(CALLBACK, ORIGIN)));

    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    expect(response.headers.get("cache-control")).toBe("no-store");

    const csp = response.headers.get("content-security-policy") ?? "";
    const scriptSrc = csp.split("; ").find((d) => d.startsWith("script-src"));

    expect(csp).toContain("default-src 'none'");
    expect(scriptSrc).toMatch(/^script-src 'self'( 'unsafe-(inline|eval)')*$/);
  });

  it("lets the page connect to its own origin and the API origin only", () => {
    vi.stubEnv("NEXT_PUBLIC_API_URL", "https://api.stead.example/");

    try {
      const response = proxy(new NextRequest(new URL(CALLBACK, ORIGIN)));
      const csp = response.headers.get("content-security-policy") ?? "";

      expect(csp.split("; ")).toContain(
        "connect-src 'self' https://api.stead.example",
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("lets the page connect to the API on the host the browser opened, in development", () => {
    vi.stubEnv("NEXT_PUBLIC_API_URL", "");
    vi.stubEnv("NODE_ENV", "development");

    try {
      const response = proxy(
        new NextRequest(new URL(CALLBACK, "http://devbox.tailnet:3000")),
      );

      const csp = response.headers.get("content-security-policy") ?? "";

      expect(csp.split("; ")).toContain(
        "connect-src 'self' http://devbox.tailnet:3001",
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("still redirects a signed-out visitor from another page", () => {
    const response = proxy(new NextRequest(new URL("/settings", ORIGIN)));

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toContain("/login?callbackUrl=");
  });

  it("exempts the callback with an issuer segment", () => {
    const response = proxy(
      new NextRequest(
        new URL(
          `/oauth/mcp/callback/${SEGMENT}?code=c0de&state=i.st4te`,
          ORIGIN,
        ),
      ),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
  });

  it("does not exempt a path below the callback", () => {
    const response = proxy(
      new NextRequest(new URL("/oauth/mcp/callback/extra?code=c", ORIGIN)),
    );

    expect(response.status).toBe(307);

    for (const path of [
      `/oauth/mcp/callback/${SEGMENT}/x`,
      `/oauth/mcp/callback/${SEGMENT}x`,
    ]) {
      expect(proxy(new NextRequest(new URL(path, ORIGIN))).status).toBe(307);
    }
  });

  it("adds no callback headers to other pages", () => {
    const response = proxy(new NextRequest(new URL("/login", ORIGIN)));

    expect(response.headers.get("referrer-policy")).toBeNull();
  });
});
