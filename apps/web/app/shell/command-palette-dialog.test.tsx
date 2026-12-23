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
import {
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";

import { chatQueryKeys } from "@/lib/services/chat/queries";
import type { ChatSearchResult } from "@/lib/services/chat/search";
import { applyLiveMessage } from "@/lib/services/live/apply-live-message";
import type { LiveMessage } from "@/lib/services/live/live-messages";
import { jsonResponse, stubFetch } from "@/lib/test-support/fetch-stub";
import { newTestQueryClient } from "@/lib/test-support/query-client";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

import { CommandPaletteDialog } from "./command-palette-dialog";

const chatId = "11111111-1111-4111-8111-111111111111";

const searchResult: ChatSearchResult = {
  id: chatId,
  title: "hello",
  snippet: null,
  updatedAt: "2026-10-16T12:00:00.000Z",
};

const chatUpserted: Extract<LiveMessage, { type: "chat.upserted" }> = {
  type: "chat.upserted",
  chat: {
    workspaceGeneration: 0,
    id: chatId,
    ownerUserId: "user-a",
    title: "hello",
    visibility: "private",
    createdAt: "2026-10-16T12:00:00.000Z",
    updatedAt: "2026-10-16T12:00:00.000Z",
    archivedAt: null,
    projectId: null,
    workspace: { root: null, pin: null },
    modelSelection: null,
    lastMessage: "hello",
    runningJobs: 0,
  },
};

let requests: Array<string>;
let searchResults: Array<ChatSearchResult>;
let searchFails: boolean;

beforeEach(() => {
  requests = [];
  searchResults = [];
  searchFails = false;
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

    if (searchFails && pathname.endsWith("/search"))
      throw new TypeError("Failed to fetch");

    return jsonResponse(
      pathname.endsWith("/search") ? { results: searchResults } : [],
    );
  });
});

afterEach(() => {
  cleanup();
  onlineManager.setOnline(true);
  vi.useRealTimers();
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

it("reads a chat it missed although a live write came before the reopen", async () => {
  const queryClient = newTestQueryClient();
  queryClient.setDefaultOptions({
    queries: { retry: false, staleTime: 60_000 },
  });
  searchResults = [searchResult];

  const { rerender } = render(palette(queryClient, true));
  fireEvent.change(searchInput(), { target: { value: "hello" } });
  await waitFor(() => expect(requests).toHaveLength(2));
  await waitFor(() => expect(queryClient.isFetching()).toBe(0));
  rerender(palette(queryClient, false));

  // A reconnect marks both lists stale. A change of one chat then writes both,
  // which marks them fresh again, without the chats created while offline.
  await act(async () => {
    applyLiveMessage(queryClient, { type: "resync" });
    applyLiveMessage(queryClient, chatUpserted);
  });
  requests.length = 0;

  rerender(palette(queryClient, true));
  await waitFor(() => expect(requests).toHaveLength(2));
  await waitFor(() => expect(queryClient.isFetching()).toBe(0));
  expect(new Set(requests)).toEqual(
    new Set(["/api/v1/chats", "/api/v1/chats/search"]),
  );

  // Typing reads the new term, never the list again.
  requests.length = 0;
  fireEvent.change(searchInput(), { target: { value: "hello world" } });
  await waitFor(() => expect(requests).toEqual(["/api/v1/chats/search"]));
  await waitFor(() => expect(queryClient.isFetching()).toBe(0));
  expect(requests).toEqual(["/api/v1/chats/search"]);
});

it("reports a failed search after one retry", async () => {
  vi.useFakeTimers();
  searchFails = true;
  // The app's client keeps TanStack's default of three retries.
  render(palette(new QueryClient(), true));
  fireEvent.change(searchInput(), { target: { value: "hello" } });

  // The debounce, then the pause before the one retry.
  await act(() => vi.advanceTimersByTimeAsync(300));
  await act(() => vi.advanceTimersByTimeAsync(1100));
  expect(screen.getByText("Could not search chats.")).toBeTruthy();
  await act(() => vi.advanceTimersByTimeAsync(60_000));
  expect(requests.filter((path) => path.endsWith("/search"))).toHaveLength(2);
});

it("reports a search made offline, and runs it again once online", async () => {
  vi.useFakeTimers();
  searchFails = true;
  searchResults = [{ ...searchResult, title: "Weekly plan" }];
  onlineManager.setOnline(false);
  render(palette(new QueryClient(), true));
  // No action and no chat title matches it.
  fireEvent.change(searchInput(), { target: { value: "zzz" } });

  // The debounce, then the pause before the one retry.
  await act(() => vi.advanceTimersByTimeAsync(300));
  await act(() => vi.advanceTimersByTimeAsync(1100));
  expect(screen.queryByText(/No matches/)).toBeNull();
  expect(screen.getByText("Could not search chats.")).toBeTruthy();

  searchFails = false;
  onlineManager.setOnline(true);
  await act(() => vi.advanceTimersByTimeAsync(100));
  expect(screen.getByText("Weekly plan")).toBeTruthy();
  expect(screen.queryByText("Could not search chats.")).toBeNull();
});
