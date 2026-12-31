// jsdom (not the workspace default "node") — useChatsQuery/useChatQuery below
// render real hooks through @testing-library/react.
// @vitest-environment jsdom
import { InfiniteQueryObserver, QueryClient } from "@tanstack/react-query";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { droppedRelay } from "./context-part-fixtures";
import { messageSeqFromMetadata, type ChatMessagesResponse } from "./history";
import { rawChatMessage } from "./message-fixtures";

import {
  type ChatResponse,
  chatMessagesQueryOptions,
  chatQueryKeys,
  ChatGroupPeriod,
  groupChatsByTimePeriod,
  isChatHistoryMissing,
  olderPageParam,
  seedChatMessagesQueryData,
  toChatHistory,
  useChatQuery,
  useChatsQuery,
} from "./queries";
import {
  jsonResponse,
  requestFromCall,
  stubFetch,
} from "../../test-support/fetch-stub";
import {
  newTestQueryClient,
  wrapperWithClient,
} from "../../test-support/query-client";

function generatedApiError(
  status: number,
): Error & { status: number; info: unknown } {
  return Object.assign(new Error(`HTTP ${status}`), { status, info: {} });
}

let fetchMock: Mock<typeof fetch>;

beforeEach(() => {
  fetchMock = stubFetch();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("groupChatsByTimePeriod", () => {
  it("groups chats by updatedAt from the api response shape", () => {
    const today = new Date();
    const oldCreatedAt = new Date(today);
    oldCreatedAt.setMonth(today.getMonth() - 2);

    const grouped = groupChatsByTimePeriod([
      {
        workspaceGeneration: 0,
        spawnedByChatId: null,
        id: "chat-1",
        title: "Updated today",
        visibility: "private",
        createdAt: oldCreatedAt.toISOString(),
        updatedAt: today.toISOString(),
        lastMessage: null,
        modelSelection: null,
        projectId: null,
        workspace: { root: null, pin: null },
        archivedAt: null,
      },
    ]);

    expect(grouped[ChatGroupPeriod.TODAY]?.map((chat) => chat.id)).toEqual([
      "chat-1",
    ]);
  });

  it("groups chats by time period even when they have the same updatedAt", () => {
    const now = new Date();

    const chat = (id: string, updatedAt: Date): ChatResponse => ({
      workspaceGeneration: 0,
      spawnedByChatId: null,
      id,
      title: id,
      visibility: "private",
      createdAt: updatedAt.toISOString(),
      updatedAt: updatedAt.toISOString(),
      lastMessage: null,
      modelSelection: null,
      projectId: null,
      workspace: { root: null, pin: null },
      archivedAt: null,
    });

    const grouped = groupChatsByTimePeriod([
      // 5 days ago falls into LAST_WEEK (between 1 and 7 days ago)
      chat("older", new Date(now.getTime() - 60_000 * 60 * 24 * 5)),
      chat("recent", now),
    ]);

    expect(grouped[ChatGroupPeriod.TODAY]?.map((c) => c.id)).toEqual([
      "recent",
    ]);
    expect(grouped[ChatGroupPeriod.LAST_WEEK]?.map((c) => c.id)).toEqual([
      "older",
    ]);
  });

  it("buckets yesterday, last month, and older separately from today/last week", () => {
    const now = new Date();

    const chat = (id: string, updatedAt: Date): ChatResponse => ({
      workspaceGeneration: 0,
      spawnedByChatId: null,
      id,
      title: id,
      visibility: "private",
      createdAt: updatedAt.toISOString(),
      updatedAt: updatedAt.toISOString(),
      lastMessage: null,
      modelSelection: null,
      projectId: null,
      workspace: { root: null, pin: null },
      archivedAt: null,
    });

    const daysAgo = (n: number) =>
      new Date(now.getTime() - 60_000 * 60 * 24 * n);

    const grouped = groupChatsByTimePeriod([
      chat("yesterday", daysAgo(1)),
      chat("three-weeks", daysAgo(21)), // > 7 days, <= 30 days: LAST_MONTH
      chat("ancient", daysAgo(90)), // > 30 days: OLDER
    ]);

    expect(grouped[ChatGroupPeriod.YESTERDAY]?.map((c) => c.id)).toEqual([
      "yesterday",
    ]);
    expect(grouped[ChatGroupPeriod.LAST_MONTH]?.map((c) => c.id)).toEqual([
      "three-weeks",
    ]);
    expect(grouped[ChatGroupPeriod.OLDER]?.map((c) => c.id)).toEqual([
      "ancient",
    ]);
  });
});

describe("chat message query options", () => {
  it("uses resource-path query keys for chat lists and messages", () => {
    expect(chatQueryKeys.all).toEqual(["chats"]);
    expect(chatQueryKeys.lists()).toEqual(["chats", "list"]);
    expect(chatQueryKeys.infinite()).toEqual(["chats", "list", "infinite"]);
    expect(chatQueryKeys.detail("chat-1")).toEqual(["chats", "chat-1"]);
    expect(chatQueryKeys.messages("chat-1")).toEqual([
      "chats",
      "chat-1",
      "messages",
    ]);
    expect(
      chatQueryKeys.targetMessages("chat-1", 9_007_199_254_740_991),
    ).toEqual(["chats", "chat-1", "messages", "target", 9_007_199_254_740_991]);
    expect(JSON.stringify(chatQueryKeys.targetMessages("chat-1", 42))).toBe(
      '["chats","chat-1","messages","target",42]',
    );
  });

  it("keeps target history in a distinct cache identity", () => {
    const queryClient = new QueryClient();

    const ordinary = {
      pages: [messagesPage([{ id: "new", seq: 900, text: "new" }])],
      pageParams: [null],
    };

    const target = {
      pages: [messagesPage([{ id: "old", seq: 42, text: "old" }])],
      pageParams: [null],
    };

    queryClient.setQueryData(chatQueryKeys.messages("chat-1"), ordinary);
    queryClient.setQueryData(
      chatQueryKeys.targetMessages("chat-1", 42),
      target,
    );

    expect(chatQueryKeys.targetMessages("chat-1", 42)).not.toEqual(
      chatQueryKeys.messages("chat-1"),
    );
    expect(queryClient.getQueryData(chatQueryKeys.messages("chat-1"))).toBe(
      ordinary,
    );
    expect(
      queryClient.getQueryData(chatQueryKeys.targetMessages("chat-1", 42)),
    ).toBe(target);
  });

  it("routes chat message history through a chat-scoped React Query key", () => {
    const options = chatMessagesQueryOptions("chat-1");

    expect(options.queryKey).toEqual(chatQueryKeys.messages("chat-1"));
    expect(
      chatMessagesQueryOptions("chat-1", { targetSeq: 42 }).queryKey,
    ).toEqual(chatQueryKeys.targetMessages("chat-1", 42));
  });

  it("leaves ordinary message queries on TanStack's default retry behavior", () => {
    const options = chatMessagesQueryOptions("chat-1");

    expect(options.retry).toBeUndefined();
  });

  it("retries only owner-scoped 404 history failures within a bounded budget", () => {
    const options = chatMessagesQueryOptions("chat-1", {
      recoverSentDraft: true,
    });

    const retry = options.retry;

    if (!(retry instanceof Function)) {
      throw new Error("sent-draft recovery must expose a retry predicate");
    }

    const missing = generatedApiError(404);
    expect(retry(0, missing)).toBe(true);
    expect(retry(1, missing)).toBe(true);
    expect(retry(2, missing)).toBe(false);
    expect(retry(0, generatedApiError(401))).toBe(false);
    expect(retry(0, generatedApiError(500))).toBe(false);
    expect(retry(0, new Error("network failure"))).toBe(false);
    expect(options).not.toHaveProperty("retryDelay");
    expect(options).not.toHaveProperty("refetchInterval");
  });

  it.each([
    [404, true],
    [401, false],
    [500, false],
  ])(
    "classifies generated HTTP status %s as history absence: %s",
    (status, expected) => {
      expect(isChatHistoryMissing(generatedApiError(status))).toBe(expected);
    },
  );

  it.each([new Error("network failure"), undefined, null, "not an error", {}])(
    "does not classify non-HTTP errors as history absence: %s",
    (error) => {
      expect(isChatHistoryMissing(error)).toBe(false);
    },
  );

  it("derives the chat message request from the query function context", async () => {
    fetchMock.mockImplementation(async () => jsonResponse({ messages: [] }));

    const options = chatMessagesQueryOptions("closed-over-chat");

    if (options.queryFn === undefined) {
      throw new Error("expected a real queryFn");
    }

    const queryFn = options.queryFn;
    const abortController = new AbortController();
    const queryClient = new QueryClient();

    await queryFn({
      queryKey: chatQueryKeys.messages("query-key-chat"),
      pageParam: null,
      direction: "backward",
      signal: abortController.signal,
      client: queryClient,
      meta: undefined,
    });

    let request = requestFromCall(fetchMock);
    expect(new URL(request.url).pathname).toBe(
      "/api/v1/chats/query-key-chat/messages",
    );
    expect(new URL(request.url).searchParams.get("limit")).toBe("40");
    expect(new URL(request.url).searchParams.has("beforeSeq")).toBe(false);

    await queryFn({
      queryKey: chatQueryKeys.messages("query-key-chat"),
      pageParam: 250,
      direction: "backward",
      signal: abortController.signal,
      client: queryClient,
      meta: undefined,
    });

    request = requestFromCall(fetchMock, 1);
    expect(new URL(request.url).searchParams.get("beforeSeq")).toBe("250");
  });

  it("requests a target window on page zero and uses only beforeSeq afterwards", async () => {
    fetchMock.mockImplementation(async () => jsonResponse({ messages: [] }));

    const options = chatMessagesQueryOptions("closed-over-chat", {
      targetSeq: 700,
    });

    if (options.queryFn === undefined) {
      throw new Error("expected a real queryFn");
    }

    const queryFn = options.queryFn;
    const abortController = new AbortController();
    const queryClient = new QueryClient();

    await queryFn({
      queryKey: chatQueryKeys.targetMessages("query-key-chat", 900),
      pageParam: null,
      direction: "backward",
      signal: abortController.signal,
      client: queryClient,
      meta: undefined,
    });

    let request = requestFromCall(fetchMock);
    expect(new URL(request.url).searchParams.get("targetSeq")).toBe("900");
    expect(new URL(request.url).searchParams.has("beforeSeq")).toBe(false);

    await queryFn({
      queryKey: chatQueryKeys.targetMessages("query-key-chat", 900),
      pageParam: 701,
      direction: "backward",
      signal: abortController.signal,
      client: queryClient,
      meta: undefined,
    });

    request = requestFromCall(fetchMock, 1);
    expect(new URL(request.url).searchParams.get("beforeSeq")).toBe("701");
    expect(new URL(request.url).searchParams.has("targetSeq")).toBe(false);
  });

  it("overwrites stale chat message cache with the SSR-provided newest page", () => {
    const queryClient = new QueryClient();
    const stalePage = messagesPage([{ id: "stale", seq: 1, text: "old" }]);
    const serverPage = messagesPage([{ id: "server", seq: 2, text: "fresh" }]);

    queryClient.setQueryData(chatQueryKeys.messages("chat-1"), {
      pages: [stalePage],
      pageParams: [null],
    });

    seedChatMessagesQueryData(queryClient, "chat-1", serverPage);

    expect(queryClient.getQueryData(chatQueryKeys.messages("chat-1"))).toEqual({
      pages: [serverPage],
      pageParams: [null],
    });
  });
});

function messagesPage(
  rows: Array<{ id: string; seq: number; text: string }>,
): ChatMessagesResponse {
  return {
    messages: rows.map(({ id, seq, text }) =>
      rawChatMessage({ id, seq, parts: [{ type: "text" as const, text }] }),
    ),
    compaction: null,
    hasOlder: false,
    latestRun: null,
    droppedMessages: [],
  };
}

describe("olderPageParam", () => {
  const page = (oldestSeq: number, hasOlder: boolean) => ({
    messages: [{ seq: oldestSeq }, { seq: oldestSeq + 1 }],
    hasOlder,
  });

  it("follows the page's oldest seq while older messages exist", () => {
    // Two rows only: a page can end by size long before the row limit.
    expect(olderPageParam(page(101, true), null)).toBe(101);
    expect(olderPageParam(page(101, true), 201)).toBe(101);
  });

  it("stops when no older message exists, however many rows the page has", () => {
    expect(olderPageParam(page(101, false), 201)).toBeUndefined();
    expect(
      olderPageParam({ messages: [], hasOlder: false }, null),
    ).toBeUndefined();
  });

  it("stops on a non-advancing cursor instead of refetching forever", () => {
    expect(olderPageParam(page(101, true), 101)).toBeUndefined();
    expect(olderPageParam(page(101, true), 42)).toBeUndefined();
  });
});

describe("chatMessagesQueryOptions", () => {
  it("keeps the messages it has when an older page or an equal read arrives", async () => {
    // More rows than the older page has, so a row moves to where another was.
    const newest = [
      { id: "m2", seq: 2, text: "two" },
      { id: "m3", seq: 3, text: "three" },
      { id: "m4", seq: 4, text: "four" },
    ];

    const older = [{ id: "m1", seq: 1, text: "one" }];

    const observer = new InfiniteQueryObserver(new QueryClient(), {
      ...chatMessagesQueryOptions("chat-1"),
      // New objects for each read, as a response body gives.
      queryFn: ({ pageParam }) =>
        Promise.resolve(
          pageParam === null
            ? { ...messagesPage(newest), hasOlder: true }
            : messagesPage(older),
        ),
    });

    const unsubscribe = observer.subscribe(() => {});
    await observer.refetch();
    const first = observer.getCurrentResult().data?.messages ?? [];
    expect(first.map(({ id }) => id)).toEqual(["m2", "m3", "m4"]);

    await observer.fetchNextPage();
    const grown = observer.getCurrentResult().data?.messages ?? [];
    expect(grown.map(({ id }) => id)).toEqual(["m1", "m2", "m3", "m4"]);
    expect(first.every((message, at) => message === grown[at + 1])).toBe(true);

    await observer.refetch();
    const read = observer.getCurrentResult().data?.messages ?? [];
    expect(read.every((message, at) => message === grown[at])).toBe(true);
    unsubscribe();
  });
});

describe("toChatHistory", () => {
  it("flattens pages oldest-first and reads the newest loaded checkpoint", () => {
    const newest = {
      ...messagesPage([
        { id: "m3", seq: 3, text: "three" },
        { id: "m4", seq: 4, text: "four" },
      ]),
      compaction: {
        absorbedThroughSeq: 2,
        summary: "earlier turns",
        createdAt: "2026-01-01T00:00:00.000Z",
        absorbedMessageCount: 2,
        stats: { beforeTokens: null, afterTokens: null, modelId: null },
      },
    };

    const older = messagesPage([
      { id: "m1", seq: 1, text: "one" },
      { id: "m2", seq: 2, text: "two" },
    ]);

    const history = toChatHistory({
      pages: [newest, older],
      pageParams: [null, 3],
    });

    expect(history.messages.map((message) => message.id)).toEqual([
      "m1",
      "m2",
      "m3",
      "m4",
    ]);
    expect(history.compaction).toBe(newest.compaction);
  });

  it("truncates at a page that failed to advance instead of flattening duplicates", () => {
    // TanStack commits a fetched page before getNextPageParam can reject it;
    // a server that ignored beforeSeq must not surface overlapping rows.
    const newest = messagesPage([
      { id: "m3", seq: 3, text: "three" },
      { id: "m4", seq: 4, text: "four" },
    ]);

    const overlapping = messagesPage([
      { id: "m3", seq: 3, text: "three" },
      { id: "m4", seq: 4, text: "four" },
    ]);

    const history = toChatHistory({
      pages: [newest, overlapping],
      pageParams: [null, 3],
    });

    expect(history.messages.map((message) => message.id)).toEqual(["m3", "m4"]);
  });

  it("shows a dropped message one time when two pages split its turn", () => {
    const dropped = { ...droppedRelay, messageId: "m1" };

    const newest = {
      ...messagesPage([{ id: "m2", seq: 2, text: "reply" }]),
      droppedMessages: [dropped],
    };

    newest.messages[0].inReplyTo = "m1";

    const older = {
      ...messagesPage([{ id: "m1", seq: 1, text: "message" }]),
      droppedMessages: [dropped],
    };

    const read = (...pages: Array<ChatMessagesResponse>) =>
      toChatHistory({ pages, pageParams: [null, 2] }).droppedMessages;

    expect(read(newest)).toEqual([{ rowId: "m2", items: [dropped] }]);
    expect(read(newest, older)).toEqual([{ rowId: "m1", items: [dropped] }]);
  });

  it("keeps a target-ended page chronological and uses its checkpoint snapshot", () => {
    const targetPage = {
      ...messagesPage([
        { id: "m701", seq: 701, text: "older" },
        { id: "m900", seq: 900, text: "target" },
      ]),
      compaction: {
        absorbedThroughSeq: 700,
        summary: "before target",
        createdAt: "2026-01-01T00:00:00.000Z",
        absorbedMessageCount: 2,
        stats: { beforeTokens: null, afterTokens: null, modelId: null },
      },
    };

    const history = toChatHistory({
      pages: [targetPage],
      pageParams: [null],
    });

    expect(
      history.messages.map((message) =>
        messageSeqFromMetadata(message.metadata),
      ),
    ).toEqual([701, 900]);
    expect(history.compaction).toBe(targetPage.compaction);
  });
});

describe("useChatsQuery", () => {
  it("sends the filters as query params and derives hasData from the pages", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse([{ id: "c1", title: "Chat", visibility: "private" }]),
    );
    const queryClient = newTestQueryClient();

    const { result } = renderHook(() => useChatsQuery({ projectId: "p1" }), {
      wrapper: wrapperWithClient(queryClient),
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    const request = requestFromCall(fetchMock);
    expect(new URL(request.url).searchParams.get("projectId")).toBe("p1");
    expect(result.current.hasData).toBe(true);
  });

  it("hasData is false when every loaded page is empty", async () => {
    fetchMock.mockResolvedValue(jsonResponse([]));
    const queryClient = newTestQueryClient();

    const { result } = renderHook(() => useChatsQuery(), {
      wrapper: wrapperWithClient(queryClient),
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.hasData).toBe(false);
  });
});

describe("useChatQuery", () => {
  it("fetches the chat under its exact detail key", async () => {
    const chat = {
      id: "c1",
      title: "Chat",
      visibility: "private",
      workspace: { root: "/home/operator/projects/stead", pin: null },
    };

    fetchMock.mockResolvedValue(jsonResponse(chat));
    const queryClient = newTestQueryClient();

    const { result } = renderHook(() => useChatQuery("c1"), {
      wrapper: wrapperWithClient(queryClient),
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual(chat);
    const request = requestFromCall(fetchMock);
    expect(new URL(request.url).pathname).toBe("/api/v1/chats/c1");
    expect(queryClient.getQueryData(chatQueryKeys.detail("c1"))).toEqual(chat);
  });

  it("stays disabled for an empty chatId (the draft/new-chat case)", () => {
    const queryClient = newTestQueryClient();

    const { result } = renderHook(() => useChatQuery(""), {
      wrapper: wrapperWithClient(queryClient),
    });

    expect(result.current.fetchStatus).toBe("idle");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
