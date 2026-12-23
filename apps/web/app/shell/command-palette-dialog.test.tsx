// @vitest-environment jsdom

/**
 * jsdom, not a story: this is Query cache behavior. The dialog stays mounted
 * after a close, and the test counts the requests it sends meanwhile.
 */

import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";

import { chatQueryKeys } from "@/lib/services/chat/queries";
import { jsonResponse, stubFetch } from "@/lib/test-support/fetch-stub";
import { newTestQueryClient } from "@/lib/test-support/query-client";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

import { CommandPaletteDialog } from "./command-palette-dialog";

let requests: Array<string>;

beforeEach(() => {
  requests = [];
  // cmdk observes its list's size and scrolls the selected row into view.
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  Element.prototype.scrollIntoView = () => {};

  stubFetch().mockImplementation(async (input) => {
    const { pathname } = new URL(
      input instanceof Request ? input.url : String(input),
    );

    requests.push(pathname);

    return jsonResponse(pathname.endsWith("/search") ? { results: [] } : []);
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const searchInput = () =>
  screen.getByPlaceholderText<HTMLInputElement>(/^Search chats/);

function palette(queryClient: QueryClient, open: boolean) {
  return (
    <QueryClientProvider client={queryClient}>
      <CommandPaletteDialog open={open} setOpen={() => {}} />
    </QueryClientProvider>
  );
}

it("sends no request while closed and refreshes the kept search on reopen", async () => {
  const queryClient = newTestQueryClient();
  // The app's default: only an invalidation makes this data stale here.
  queryClient.setDefaultOptions({
    queries: { retry: false, staleTime: 60_000 },
  });

  const { rerender } = render(palette(queryClient, true));
  fireEvent.change(searchInput(), { target: { value: "hello" } });
  await waitFor(() =>
    expect(requests).toEqual(["/api/v1/chats", "/api/v1/chats/search"]),
  );
  await waitFor(() => expect(queryClient.isFetching()).toBe(0));

  rerender(palette(queryClient, false));
  requests.length = 0;
  // Every list-changing mutation and finished turn does this.
  await act(() =>
    queryClient.invalidateQueries({ queryKey: chatQueryKeys.lists() }),
  );
  expect(requests).toEqual([]);

  rerender(palette(queryClient, true));
  expect(searchInput().value).toBe("hello");
  await waitFor(() =>
    expect(new Set(requests)).toEqual(
      new Set(["/api/v1/chats", "/api/v1/chats/search"]),
    ),
  );
});
