import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
  type Mock,
} from "vitest";

import {
  InfiniteQueryObserver,
  QueryClient,
  type InfiniteData,
} from "@tanstack/react-query";

import type { ChatLatestRunResponse } from "../../api/generated/models";
import {
  activeRunsToTrackArgs,
  fetchActiveRuns,
  fetchRun,
  refreshUnsentHostMessage,
  type ActiveRun,
} from "./active-runs";
import { chatMessageItem } from "./context-part-fixtures";
import type { ChatMessageResponse, ChatMessagesResponse } from "./history";
import { rawChatMessage } from "./message-fixtures";
import { chatQueryKeys } from "./queries";
import {
  jsonResponse,
  requestFromCall,
  stubFetch,
} from "../../test-support/fetch-stub";

// Real generated endpoints + the real authenticated-fetch policy run
// unmocked; only the actual network boundary (globalThis.fetch, the seam
// documented in lib/api/CLAUDE.md) is stubbed with a real Response.
let fetchMock: Mock<typeof fetch>;

beforeEach(() => {
  fetchMock = stubFetch();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("fetchRun", () => {
  it("GETs the run and returns it", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ id: "run-1", status: "running_model" }),
    );

    const run = await fetchRun("run-1");

    const request = requestFromCall(fetchMock);
    expect(request.method).toBe("GET");
    expect(new URL(request.url).pathname).toBe("/api/v1/runs/run-1");
    expect(run).toEqual({ id: "run-1", status: "running_model" });
  });

  it("returns null on 404 (run gone — e.g. chat deleted)", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ message: "gone" }, 404));
    await expect(fetchRun("gone")).resolves.toBeNull();
  });

  it("propagates non-404 errors", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ message: "down" }, 500));
    await expect(fetchRun("run-x")).rejects.toMatchObject({
      status: 500,
      info: { message: "down" },
    });
  });

  it("uses the generated me binding for active runs", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse([
        {
          runId: "run-1",
          chatId: "chat-1",
          chatTitle: "Chat",
          subagent: false,
          status: "running_model",
          createdAt: "2026-07-03T00:00:00.000Z",
        },
      ]),
    );

    await expect(fetchActiveRuns()).resolves.toHaveLength(1);
    const request = requestFromCall(fetchMock);
    expect(request.method).toBe("GET");
    expect(
      `${new URL(request.url).pathname}${new URL(request.url).search}`,
    ).toBe("/api/v1/me/runs?status=active");
  });
});

const run = (runId: string, chatId: string, chatTitle: string): ActiveRun => ({
  runId,
  chatId,
  chatTitle,
  subagent: false,
  status: "running_model",
  quotaWait: null,
  createdAt: "2026-07-03T00:00:00.000Z",
});

describe("activeRunsToTrackArgs", () => {
  it("maps each active run to trackRun(runId, chatId, title) args", () => {
    expect(
      activeRunsToTrackArgs([
        run("r1", "c1", "First"),
        run("r2", "c2", "Second"),
      ]),
    ).toEqual([
      ["r1", "c1", "First"],
      ["r2", "c2", "Second"],
    ]);
  });

  it("maps an empty set to no args", () => {
    expect(activeRunsToTrackArgs([])).toEqual([]);
  });

  it("falls back to the sidebar's own untitled-chat placeholder for a still-untitled chat", () => {
    expect(
      activeRunsToTrackArgs([
        { ...run("r1", "c1", "unused"), chatTitle: null },
      ]),
    ).toEqual([["r1", "c1", "New chat"]]);
  });
});

describe("refreshUnsentHostMessage", () => {
  const liveRun: ChatLatestRunResponse = {
    id: "run-2",
    kind: "turn",
    messageId: "m2",
    status: "running_model",
    followUpAction: null,
    selector: "m",
    modelId: "m",
    effort: null,
    permissionMode: "default",
    error: null,
    errorCode: null,
    errorResetsAt: null,
    quotaWait: null,
  };

  const delivered = (
    overrides: Partial<ChatMessageResponse> = {},
  ): ChatMessagesResponse => ({
    compaction: null,
    latestRun: liveRun,
    droppedMessages: [],
    messages: [
      // An earlier host message without parts is not the one the Run sends.
      rawChatMessage({ id: "m0", seq: 1, role: "user", host: true }),
      rawChatMessage({
        id: "m2",
        seq: 2,
        role: "user",
        host: true,
        ...overrides,
      }),
    ],
  });

  const sent = delivered({ parts: [chatMessageItem] });

  /** An open Chat whose cache holds `cached` and whose API answers `stored`. */
  function openChat(cached: ChatMessagesResponse) {
    const queryClient = new QueryClient();
    const queryKey = chatQueryKeys.messages("chat-1");
    let stored = cached;
    const read = vi.fn(async () => stored);

    queryClient.setQueryData<InfiniteData<ChatMessagesResponse, number | null>>(
      queryKey,
      { pages: [cached], pageParams: [null] },
    );

    const observer = new InfiniteQueryObserver(queryClient, {
      queryKey,
      queryFn: read,
      initialPageParam: 0,
      getNextPageParam: () => 1,
      staleTime: Infinity,
    });

    onTestFinished(observer.subscribe(() => {}));

    return {
      queryClient,
      observer,
      read,
      store: (next: ChatMessagesResponse) => (stored = next),
      shown: () => observer.getCurrentResult().data?.pages[0],
    };
  }

  it("reads the notices of a message once its Run sends it", async () => {
    const chat = openChat(delivered());
    chat.store(sent);

    refreshUnsentHostMessage(chat.queryClient, "chat-1", "run-2");
    await vi.waitFor(() => expect(chat.shown()).toEqual(sent));

    refreshUnsentHostMessage(chat.queryClient, "chat-1", "run-2");
    expect(chat.read).toHaveBeenCalledOnce();
  });

  it("reads again on the next progress when the message was not sent yet", async () => {
    const chat = openChat(delivered());

    refreshUnsentHostMessage(chat.queryClient, "chat-1", "run-2");
    await vi.waitFor(() =>
      expect(chat.observer.getCurrentResult().isFetching).toBe(false),
    );
    expect(chat.shown()).toEqual(delivered());

    chat.store(sent);
    refreshUnsentHostMessage(chat.queryClient, "chat-1", "run-2");
    await vi.waitFor(() => expect(chat.shown()).toEqual(sent));
  });

  it.each([
    ["an owner message", delivered({ host: false })],
    ["a host message with its notices", sent],
    ["a Chat with no Run", { ...delivered(), latestRun: null }],
  ])("reads nothing for %s", (_case, cached) => {
    const chat = openChat(cached);

    refreshUnsentHostMessage(chat.queryClient, "chat-1", "run-2");

    expect(chat.read).not.toHaveBeenCalled();
  });

  it("reads nothing for the progress of another Chat", () => {
    const chat = openChat(delivered());

    refreshUnsentHostMessage(chat.queryClient, "chat-2", "run-2");

    expect(chat.read).not.toHaveBeenCalled();
  });

  it("reads the latest page once more after a read of an older page", async () => {
    const chat = openChat(delivered());
    const older = chat.observer.fetchNextPage();

    refreshUnsentHostMessage(chat.queryClient, "chat-1", "run-2");
    await older;
    // The read in flight keeps its older page, and its answer has no notices.
    expect(chat.observer.getCurrentResult().data?.pages).toHaveLength(2);
    expect(chat.read).toHaveBeenCalledOnce();

    chat.store(sent);
    await vi.waitFor(() => expect(chat.shown()).toEqual(sent));
    expect(chat.observer.getCurrentResult().data?.pages).toHaveLength(2);
  });

  it("does not repeat that read while the message has no notices", async () => {
    const chat = openChat(delivered());
    const older = chat.observer.fetchNextPage();

    refreshUnsentHostMessage(chat.queryClient, "chat-1", "run-2");
    await older;

    // The older page, then one read of the two pages.
    await vi.waitFor(() => expect(chat.read).toHaveBeenCalledTimes(3));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(chat.read).toHaveBeenCalledTimes(3);
  });
});
