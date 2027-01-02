// @vitest-environment jsdom

/**
 * When a Chat page reports an outcome as seen (unseen-chat-outcomes D6). The
 * report clears a mark on every device, so most cases here are the ones where
 * it must stay silent.
 */

import type { ComponentProps } from "react";

import { act, cleanup, render, waitFor } from "@testing-library/react";
import type { InfiniteData, QueryClient } from "@tanstack/react-query";
import { QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";

import { chatQueryKeys, type ChatResponse } from "@/lib/services/chat/queries";
import {
  emptyResponse,
  jsonResponse,
  requestFromCall,
  stubFetch,
} from "@/lib/test-support/fetch-stub";
import { newTestQueryClient } from "@/lib/test-support/query-client";
import { ChatSeenReporter } from "./chat-seen-reporter";

const CHAT = "0b7e6c1a-3f52-4d8e-9a41-6c2d5e8f1b37";
const RUN = "7d1f4a52-0c3b-4e6d-8f19-2a5b6c7d8e90";
const OTHER_RUN = "1c9e3b74-5a20-4f8b-9d61-3e7f8a9b0c12";
const LIST_KEY = chatQueryKeys.infinite({ pinned: "exclude" });

const failed = { id: RUN, outcome: "failed" } as const;
const completed = { id: RUN, outcome: "completed" } as const;

const turn = (
  status: "running_model" | "completed" | "failed" | "cancelled",
  id = RUN,
) => ({ id, kind: "turn", status }) as const;

const reply = (runId: string) =>
  ({ id: runId, role: "assistant", metadata: undefined }) as const;

let fetchMock: Mock<typeof fetch>;
let focused: boolean;

function setAttention(next: boolean): void {
  focused = next;
  act(() => {
    window.dispatchEvent(new Event(next ? "focus" : "blur"));
  });
}

function chat(unseenRun: ChatResponse["unseenRun"]): ChatResponse {
  return {
    id: CHAT,
    title: "Chat",
    visibility: "private",
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    archivedAt: null,
    projectId: null,
    workspace: { root: null, pin: null },
    workspaceGeneration: 0,
    modelSelection: null,
    unseenRun,
  };
}

function seedList(
  queryClient: QueryClient,
  unseenRun: ChatResponse["unseenRun"],
) {
  queryClient.setQueryData<InfiniteData<Array<ChatResponse>>>(LIST_KEY, {
    pages: [[chat(unseenRun)]],
    pageParams: [undefined],
  });
}

const listed = (queryClient: QueryClient) =>
  queryClient.getQueryData<InfiniteData<Array<ChatResponse>>>(LIST_KEY)
    ?.pages[0]?.[0]?.unseenRun;

type ReportedView = Partial<
  Omit<ComponentProps<typeof ChatSeenReporter>, "chatId">
>;

function open(view: ReportedView, unseenRun?: ChatResponse["unseenRun"]) {
  const queryClient = newTestQueryClient();

  if (unseenRun !== undefined) seedList(queryClient, unseenRun);

  const element = (next: ReportedView) => (
    <QueryClientProvider client={queryClient}>
      <ChatSeenReporter
        chatId={CHAT}
        latestRun={null}
        messages={[]}
        mountedAfterTargetSend={false}
        showsNewest
        {...next}
      />
    </QueryClientProvider>
  );

  const { rerender } = render(element(view));

  return {
    queryClient,
    update: (next: ReportedView) => rerender(element(next)),
  };
}

/** The Run ids reported so far. */
async function reports(): Promise<Array<unknown>> {
  return Promise.all(
    fetchMock.mock.calls.map(async (_call, index) => {
      const request = requestFromCall(fetchMock, index);
      expect(request.method).toBe("PUT");
      expect(new URL(request.url).pathname).toBe(`/api/v1/chats/${CHAT}/seen`);

      return request.clone().json();
    }),
  );
}

/** Lets an unwanted report surface before asserting that none was sent. */
const settle = () => act(() => new Promise((done) => setTimeout(done, 10)));

beforeEach(() => {
  focused = true;
  vi.spyOn(document, "hasFocus").mockImplementation(() => focused);
  fetchMock = stubFetch();
  fetchMock.mockImplementation(() => Promise.resolve(emptyResponse()));
});

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("ChatSeenReporter", () => {
  it("reports the outcome the page shows and clears the mark at once", async () => {
    const { queryClient } = open({ latestRun: turn("failed") }, failed);

    expect(listed(queryClient)).toBeNull();
    await waitFor(async () =>
      expect(await reports()).toEqual([{ runId: RUN }]),
    );
  });

  it("reports a Run that ends while the page is open, once", async () => {
    const { queryClient, update } = open(
      { latestRun: turn("running_model"), messages: [reply(RUN)] },
      null,
    );

    await settle();
    expect(fetchMock).not.toHaveBeenCalled();

    update({ latestRun: turn("completed"), messages: [reply(RUN)] });
    act(() => seedList(queryClient, completed));

    await waitFor(async () =>
      expect(await reports()).toEqual([{ runId: RUN }]),
    );
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("waits for focus", async () => {
    focused = false;
    const { queryClient } = open({ latestRun: turn("failed") }, failed);
    await settle();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(listed(queryClient)).toEqual(failed);

    setAttention(true);
    await waitFor(async () =>
      expect(await reports()).toEqual([{ runId: RUN }]),
    );
  });

  it("waits for visibility", async () => {
    const visibility = vi
      .spyOn(document, "visibilityState", "get")
      .mockReturnValue("hidden");

    open({ latestRun: turn("failed") }, failed);
    await settle();
    expect(fetchMock).not.toHaveBeenCalled();

    visibility.mockReturnValue("visible");
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  });

  it("reports the turn whose reply is shown when a compaction followed it", async () => {
    open(
      {
        latestRun: { id: OTHER_RUN, kind: "compaction", status: "completed" },
        messages: [reply(RUN)],
      },
      completed,
    );

    await waitFor(async () =>
      expect(await reports()).toEqual([{ runId: RUN }]),
    );
  });

  it("reads the Run of a stored reply from its usage", async () => {
    open(
      {
        latestRun: { id: OTHER_RUN, kind: "compaction", status: "completed" },
        messages: [
          {
            id: "stored-reply",
            role: "assistant",
            metadata: { usage: { runId: RUN } },
          },
        ],
      },
      completed,
    );

    await waitFor(async () =>
      expect(await reports()).toEqual([{ runId: RUN }]),
    );
  });

  it.each([
    [
      "a message address that loads no reply of the Run",
      {
        latestRun: turn("failed"),
        messages: [reply(OTHER_RUN)],
        showsNewest: false,
      },
      failed,
    ],
    [
      "history that does not hold the unseen Run yet",
      {
        latestRun: turn("completed", OTHER_RUN),
        messages: [reply(OTHER_RUN)],
      },
      failed,
    ],
    ["a Chat with nothing unseen", { latestRun: turn("completed") }, null],
    ["a live Run and no loaded record", { latestRun: turn("running_model") }],
    ["a cancelled Run and no loaded record", { latestRun: turn("cancelled") }],
  ] as const)("stays silent for %s", async (_label, view, unseenRun?) => {
    open(view, unseenRun);
    await settle();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("stays silent while the newest view stands in for a message address", async () => {
    // An in-app link to `#msg-N` renders the newest view once before the
    // message's window replaces it.
    window.history.replaceState(null, "", "/chat/x#msg-3");
    open({ latestRun: turn("failed") }, failed);
    await settle();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports from the newest view that a send at a message address returned to", async () => {
    window.history.replaceState(null, "", "/chat/x#msg-3");
    open({ latestRun: turn("failed"), mountedAfterTargetSend: true }, failed);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  });

  it("stays silent about a newer turn while the history still ends with an earlier compaction", async () => {
    // The live Chat record arrives before the history is read again.
    const { update } = open(
      {
        latestRun: { id: OTHER_RUN, kind: "compaction", status: "completed" },
        messages: [reply("an-earlier-run")],
      },
      completed,
    );

    await settle();
    expect(await reports()).toEqual([]);

    update({
      latestRun: turn("completed"),
      messages: [reply("an-earlier-run"), reply(RUN)],
    });
    await waitFor(async () =>
      expect(await reports()).toEqual([{ runId: RUN }]),
    );
  });

  it("clears a mark that a list read from before the report puts back", async () => {
    let answer = () => {};

    fetchMock.mockImplementation(
      () =>
        new Promise((resolve) => {
          answer = () => resolve(emptyResponse());
        }),
    );
    const { queryClient } = open({ latestRun: turn("failed") }, failed);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    act(() => seedList(queryClient, failed));
    expect(listed(queryClient)).toEqual(failed);
    answer();
    await waitFor(() => expect(listed(queryClient)).toBeNull());
  });

  it("reports the shown Run when no loaded record has the field", async () => {
    open({ latestRun: turn("completed") });

    await waitFor(async () =>
      expect(await reports()).toEqual([{ runId: RUN }]),
    );
  });

  it("does not repeat a failed report until the page gains focus again", async () => {
    fetchMock.mockImplementation(() => Promise.resolve(jsonResponse({}, 500)));
    const { queryClient } = open({ latestRun: turn("failed") }, failed);
    await waitFor(() =>
      expect(queryClient.getQueryState(LIST_KEY)?.isInvalidated).toBe(true),
    );

    // The next list read restores the mark.
    act(() => seedList(queryClient, failed));
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(listed(queryClient)).toEqual(failed);

    setAttention(false);
    setAttention(true);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  });

  it("reports the next Run after a failed report", async () => {
    fetchMock.mockImplementation(() => Promise.resolve(jsonResponse({}, 500)));
    const { queryClient, update } = open({ latestRun: turn("failed") }, failed);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    update({ latestRun: turn("completed", OTHER_RUN) });
    act(() => seedList(queryClient, { id: OTHER_RUN, outcome: "completed" }));
    await waitFor(async () =>
      expect(await reports()).toEqual([{ runId: RUN }, { runId: OTHER_RUN }]),
    );
  });
});
