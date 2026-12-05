// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { jsonResponse, stubFetch } from "@/lib/test-support/fetch-stub";
import { SessionContinuation } from "./session-continuation";

const router = vi.hoisted(() => ({ refresh: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => router }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  router.refresh.mockClear();
});

it("refreshes the server page when the current browser session still works", async () => {
  const fetchMock = stubFetch();
  fetchMock.mockResolvedValue(jsonResponse({ id: "current-owner" }));

  render(<SessionContinuation />);

  await waitFor(() => expect(router.refresh).toHaveBeenCalledOnce());
});

it("offers a manual retry without refreshing when the session check is unavailable", async () => {
  const fetchMock = stubFetch();
  const response = Promise.withResolvers<Response>();
  fetchMock.mockReturnValue(response.promise);

  render(<SessionContinuation />);

  expect(screen.getByText("Checking your session…")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();

  response.resolve(new Response(null, { status: 503 }));

  expect(await screen.findByRole("button", { name: "Try again" })).toBeTruthy();
  expect(router.refresh).not.toHaveBeenCalled();
});
