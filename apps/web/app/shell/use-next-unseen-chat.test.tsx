// @vitest-environment jsdom

/**
 * "Go to the next unseen chat" over the real list queries: the sidebar's
 * order, the wrap at its end, what is left out, and what the owner hears when
 * there is nowhere to go.
 */

import { act, cleanup, renderHook } from "@testing-library/react";
import type { Mock } from "vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "@workspace/ui/components/sonner";

import type { ChatListItemResponse } from "@/lib/api/generated/models";
import { invalidateOwnerLists } from "@/lib/services/live/apply-live-message";
import { jsonResponse, stubFetch } from "@/lib/test-support/fetch-stub";
import {
  newTestQueryClient,
  wrapperWithClient,
} from "@/lib/test-support/query-client";
import { useNextUnseenChat } from "./use-next-unseen-chat";

const push = vi.fn();
let pathname = "/";

vi.mock("next/navigation", () => ({
  usePathname: () => pathname,
  useRouter: () => ({ push }),
}));

let fetchMock: Mock<typeof fetch>;
let pinned: Array<ChatListItemResponse>;
let listed: Array<ChatListItemResponse>;

function chat(
  id: string,
  fields: Partial<ChatListItemResponse> = {},
): ChatListItemResponse {
  return {
    id,
    ownerUserId: "u1",
    title: id,
    visibility: "private",
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    archivedAt: null,
    projectId: null,
    workspace: { root: null, pin: null },
    workspaceGeneration: 0,
    modelSelection: null,
    lastMessage: null,
    runningJobs: 0,
    unseenRun: { id: `run-${id}`, outcome: "failed" },
    ...fields,
  };
}

const seen = { unseenRun: null };

beforeEach(() => {
  pathname = "/";
  push.mockClear();
  pinned = [];
  listed = [];
  fetchMock = stubFetch();
  fetchMock.mockImplementation(async (input) => {
    const { searchParams } = new URL(
      input instanceof Request ? input.url : String(input),
    );

    return jsonResponse(
      searchParams.get("pinned") === "only" ? pinned : listed,
    );
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function go(from = "/", client = newTestQueryClient()) {
  pathname = from;

  const { result } = renderHook(() => useNextUnseenChat(), {
    wrapper: wrapperWithClient(client),
  });

  await act(() => result.current());
}

describe("useNextUnseenChat", () => {
  it.each([
    ["the first row from a page with no chat", "/", "p1"],
    ["the row below the open chat, across sections", "/chat/p1", "c2"],
    ["the row below an open seen chat", "/chat/c1", "c2"],
    ["the top again after the last row", "/chat/c3", "p1"],
    ["the top from a chat the lists do not hold", "/chat/elsewhere", "p1"],
  ])("opens %s", async (_label, from, expected) => {
    pinned = [
      chat("p1"),
      chat("p2", { archivedAt: "2026-12-02T00:00:00.000Z" }),
    ];
    listed = [chat("c1", seen), chat("c2"), chat("c3")];

    await go(from);
    expect(push).toHaveBeenCalledExactlyOnceWith(`/chat/${expected}`);
  });

  it("reads a loaded list again only after a reconnect made it invalid", async () => {
    const client = newTestQueryClient();
    listed = [chat("c1"), chat("c2", seen)];
    await go("/", client);
    const reads = fetchMock.mock.calls.length;

    // Live updates keep a loaded list current, so nothing is read.
    await go("/", client);
    expect(fetchMock.mock.calls).toHaveLength(reads);

    // What ended while the client was offline is not in the loaded list.
    listed = [chat("c1", seen), chat("c2")];
    invalidateOwnerLists(client);
    push.mockClear();
    await go("/", client);
    expect(push).toHaveBeenCalledExactlyOnceWith("/chat/c2");
  });

  it("stays on the page and says so when no other chat is unseen", async () => {
    const message = vi.spyOn(toast, "message");
    listed = [chat("c1"), chat("c2", seen)];

    await go("/chat/c1");
    expect(push).not.toHaveBeenCalled();
    expect(message).toHaveBeenCalledWith("No unseen chats.", {
      id: "next-unseen-chat",
    });
  });

  it("reports a list that could not be read", async () => {
    const message = vi.spyOn(toast, "error");
    fetchMock.mockImplementation(async () => jsonResponse({}, 500));

    await go();
    expect(push).not.toHaveBeenCalled();
    expect(message).toHaveBeenCalledWith("Couldn't load your chats.", {
      id: "next-unseen-chat",
    });
  });
});
