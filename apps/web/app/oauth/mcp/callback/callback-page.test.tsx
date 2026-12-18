// @vitest-environment jsdom

/**
 * The one case the stories cannot reach: a story renders the view from props,
 * and only this page reads and then removes the real address-bar query.
 */

import { afterEach, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

import { CallbackPage } from "./callback-page";

const CODE = "c0de-secret";
const STATE = "i.st4te-secret";

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

it("removes the query from the address bar and shows the completion value", async () => {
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
