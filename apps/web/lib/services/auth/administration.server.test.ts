import { afterEach, describe, expect, it, vi } from "vitest";

import { readAdministrationAccess } from "./administration.server";

const session = "fixture-session";

function installFetch(response: () => Promise<Response>) {
  const fetch = vi.fn<typeof globalThis.fetch>(response);
  vi.stubGlobal("fetch", fetch);
  vi.stubEnv("NEXT_PUBLIC_API_URL", "http://api.example.test");

  return fetch;
}

function decision(value: boolean | string | undefined): Response {
  return Response.json({ canAccessAdministration: value });
}

describe("readAdministrationAccess", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("asks for a fresh current-user decision with only the session cookie", async () => {
    const fetch = installFetch(() => Promise.resolve(decision(true)));

    await expect(readAdministrationAccess(session)).resolves.toBe(true);
    expect(fetch).toHaveBeenCalledOnce();

    const [request] = fetch.mock.calls[0]!;

    if (!(request instanceof Request)) throw new Error("Expected a Request");

    expect(request.url).toBe("http://api.example.test/auth/v1/me");
    expect(request.headers.get("cookie")).toBe(`stead_session=${session}`);
    expect(request.cache).toBe("no-store");
  });

  it("never contacts the API without a session", async () => {
    const fetch = installFetch(() => Promise.resolve(decision(true)));

    await expect(readAdministrationAccess(undefined)).resolves.toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([false, undefined, "true"])(
    "does not grant access for %s",
    async (value) => {
      installFetch(() => Promise.resolve(decision(value)));

      await expect(readAdministrationAccess(session)).resolves.toBe(false);
    },
  );

  it("rejects a failed request even if its body reports access", async () => {
    installFetch(() =>
      Promise.resolve(
        Response.json({ canAccessAdministration: true }, { status: 401 }),
      ),
    );

    await expect(readAdministrationAccess(session)).resolves.toBe(false);
  });

  it("fails closed when the API cannot be reached", async () => {
    installFetch(() => Promise.reject(new TypeError("Network failure")));

    await expect(readAdministrationAccess(session)).resolves.toBe(false);
  });
});
