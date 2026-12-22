// @vitest-environment jsdom

/**
 * The one case the stories cannot reach: a story renders the view from props,
 * and only this page reads and then removes the real address-bar query.
 */

import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

import { CallbackPage } from "./callback-page";

const CODE = "c0de-secret";
const STATE = "i.st4te-secret";

const OWNER_STATE = "o.st4te-secret";
const SEGMENT = "ZE2J8ayaFIfCkeB3Lk-qemb1r9-rp1zMy8gyNIm2Xq0";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

/** Stubs the API with one answer and records each request. */
function stubApi(
  status: number,
  body: Readonly<Record<string, string | null>>,
) {
  const requests: Array<Request> = [];

  vi.stubGlobal(
    "fetch",
    vi.fn((input: Request) => {
      requests.push(input);

      return Promise.resolve(
        new Response(JSON.stringify(body), {
          status,
          headers: { "content-type": "application/json" },
        }),
      );
    }),
  );

  return requests;
}

it("removes the query from the address bar and shows the completion value", async () => {
  const requests = stubApi(500, {});

  window.history.replaceState(
    null,
    "",
    `/oauth/mcp/callback?code=${CODE}&state=${STATE}`,
  );

  render(<CallbackPage />);

  const field = await screen.findByLabelText("Completion value");

  expect(window.location.pathname).toBe("/oauth/mcp/callback");
  expect(window.location.search).toBe("");
  expect(window.location.href).not.toContain(CODE);
  const value = field.textContent ?? "";

  expect(JSON.parse(atob(value))).toStrictEqual({
    code: CODE,
    state: STATE,
  });
  // An installation state stays in the browser.
  expect(requests).toEqual([]);
});

it("puts the issuer segment of the path into the completion value", async () => {
  const segment = "ZE2J8ayaFIfCkeB3Lk-qemb1r9-rp1zMy8gyNIm2Xq0";

  window.history.replaceState(
    null,
    "",
    `/oauth/mcp/callback/${segment}?code=${CODE}&state=${STATE}`,
  );

  render(<CallbackPage />);

  const field = await screen.findByLabelText("Completion value");

  expect(window.location.pathname).toBe(`/oauth/mcp/callback/${segment}`);
  expect(window.location.search).toBe("");
  expect(JSON.parse(atob(field.textContent ?? ""))).toStrictEqual({
    code: CODE,
    state: STATE,
    segment,
  });
});

it("shows a refusal with no value for a callback that reports an error", async () => {
  window.history.replaceState(
    null,
    "",
    `/oauth/mcp/callback?error=access_denied&code=${CODE}&state=${STATE}`,
  );

  const { container } = render(<CallbackPage />);

  await screen.findByText("Authorization failed");

  expect(window.location.search).toBe("");
  expect(container.innerHTML).not.toContain(CODE);
  expect(screen.queryByLabelText("Completion value")).toBeNull();
});

it("An owner who denies consent is told to select Connect again", async () => {
  const requests = stubApi(200, { serverName: "docs", chatId: "chat-1" });

  window.history.replaceState(
    null,
    "",
    `/oauth/mcp/callback?error=access_denied&state=${OWNER_STATE}`,
  );

  const { container } = render(<CallbackPage />);

  await screen.findByText(
    "Check that you are signed in to Stead, then select Connect again.",
  );

  expect(screen.queryByText(/mcp:login/)).toBeNull();
  expect(container.innerHTML).not.toContain(OWNER_STATE);
  expect(requests).toHaveLength(0);
});

it("The callback page completes an owner login and links back to the Chat", async () => {
  const requests = stubApi(200, { serverName: "docs", chatId: "chat-1" });

  window.history.replaceState(
    null,
    "",
    `/oauth/mcp/callback/${SEGMENT}?code=${CODE}&state=${OWNER_STATE}&iss=https%3A%2F%2Fauth.example`,
  );

  const { container } = render(<CallbackPage />);

  await screen.findByText("docs is connected.");

  expect(
    screen.getByRole("link", { name: "Back to the Chat" }).getAttribute("href"),
  ).toBe("/chat/chat-1");
  expect(window.location.search).toBe("");
  expect(requests).toHaveLength(1);
  expect(requests[0]?.method).toBe("POST");
  expect(requests[0]?.credentials).toBe("include");
  expect(new URL(requests[0]?.url ?? "").pathname).toBe(
    "/api/v1/mcp/oauth/complete",
  );
  await expect(requests[0]?.json()).resolves.toStrictEqual({
    code: CODE,
    state: OWNER_STATE,
    iss: "https://auth.example",
    segment: SEGMENT,
  });
  expect(container.innerHTML).not.toContain(CODE);
  expect(screen.queryByLabelText("Completion value")).toBeNull();
});

it("A login that started in Settings links back to Settings", async () => {
  stubApi(200, { serverName: "docs", chatId: null });

  window.history.replaceState(
    null,
    "",
    `/oauth/mcp/callback/${SEGMENT}?code=${CODE}&state=${OWNER_STATE}`,
  );

  render(<CallbackPage />);

  expect(
    (
      await screen.findByRole("link", { name: "Back to Settings" })
    ).getAttribute("href"),
  ).toBe("/settings/mcp-servers");
});

it.each([
  ["An owner state with no login shows a failure", 404],
  ["An owner state with no session shows a failure", 401],
])("%s", async (_name, status) => {
  stubApi(status, { reason: "login_not_found" });

  window.history.replaceState(
    null,
    "",
    `/oauth/mcp/callback?code=${CODE}&state=${OWNER_STATE}`,
  );

  const { container } = render(<CallbackPage />);

  await screen.findByText(
    "Check that you are signed in to Stead, then select Connect again.",
  );

  expect(container.innerHTML).not.toContain(CODE);
  expect(screen.queryByLabelText("Completion value")).toBeNull();
});
