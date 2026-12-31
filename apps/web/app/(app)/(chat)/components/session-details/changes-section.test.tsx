// @vitest-environment jsdom

import * as React from "react";
import { afterEach, beforeEach, expect, it, vi, type Mock } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { jsonResponse, stubFetch } from "@/lib/test-support/fetch-stub";
import {
  useChangesSection,
  type ChangesSectionViewProps,
} from "./changes-section";

let fetchMock: Mock<typeof fetch>;

beforeEach(() => {
  fetchMock = stubFetch();
  fetchMock.mockImplementation(async (input, init) => {
    const method = input instanceof Request ? input.method : init?.method;

    return method === "POST"
      ? jsonResponse(
          { statusCode: 422, code: "invalid_path", message: "Not a PR URL." },
          422,
        )
      : jsonResponse({ items: [] });
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function viewProps(view: { content: React.ReactNode }) {
  if (!React.isValidElement<ChangesSectionViewProps>(view.content))
    throw new Error("The Changes section renders no view.");

  return view.content.props;
}

it("keeps a failed add in the Chat where it happened", async () => {
  const queryClient = new QueryClient({
    defaultOptions: { mutations: { retry: false }, queries: { retry: false } },
  });

  const { result, rerender } = renderHook(
    ({ chatId }: { chatId: string }) => useChangesSection(chatId, true),
    {
      initialProps: { chatId: "chat-a" },
      wrapper: ({ children }: { children: React.ReactNode }) => (
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      ),
    },
  );

  act(() => {
    viewProps(result.current).onAdd?.("https://example.com/x", () => {});
  });

  await waitFor(() => {
    expect(viewProps(result.current).addError).toBeDefined();
  });

  rerender({ chatId: "chat-b" });

  expect(viewProps(result.current).addError).toBeUndefined();
  expect(viewProps(result.current).adding).toBe(false);
});

it.each([
  [[], "None linked"],
  [["https://github.com/o/r/pull/7"], "1 pull request"],
  [
    [
      "https://gitlab.com/g/p/-/merge_requests/7",
      "https://gitlab.com/g/p/-/merge_requests/8",
    ],
    "2 merge requests",
  ],
  [
    [
      "https://github.com/o/r/pull/7",
      "https://gitlab.com/g/p/-/merge_requests/7",
    ],
    "2 changes",
  ],
])("sums up the links %j as %s", async (urls, summary) => {
  fetchMock.mockImplementation(async () =>
    jsonResponse({
      items: urls.map((url, index) => ({
        id: `link-${String(index)}`,
        url,
        number: 7,
        origin: "owner",
        createdAt: "2026-12-31T00:00:00.000Z",
        status: null,
      })),
    }),
  );

  const queryClient = new QueryClient();

  const { result } = renderHook(() => useChangesSection("chat-a", true), {
    wrapper: ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  });

  await waitFor(() => {
    expect(viewProps(result.current).loading).toBe(false);
  });
  expect(result.current.summary).toBe(summary);
});
