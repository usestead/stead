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
          { statusCode: 400, error: "invalid_path", message: "Not a PR URL." },
          400,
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
