// @vitest-environment jsdom

/**
 * The real LiveUpdatesProvider and its ActiveRunsProvider integration against
 * a fake WebSocket: connection state, batched invalidations, run progress
 * fan-out, reconnect after a close, and teardown on unmount. The network
 * behind ActiveRunsProvider is a stubbed fetch routed by pathname.
 */

import { useEffect, useState } from "react";

import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import {
  QueryClient,
  QueryClientProvider,
  QueryObserver,
} from "@tanstack/react-query";

import type {
  ActiveRunResponse,
  ChatLatestRunResponse,
  ChatMonitorResponse,
} from "@/lib/api/generated/models";
import {
  activeRunsQueryKeys,
  syncRunHistory,
} from "@/lib/services/chat/active-runs";
import { chatMessageItem } from "@/lib/services/chat/context-part-fixtures";
import type { ChatMessageResponse } from "@/lib/services/chat/history";
import { rawChatMessage } from "@/lib/services/chat/message-fixtures";
import { chatQueryKeys } from "@/lib/services/chat/queries";
import { chatLinksQueryKeys } from "@/lib/services/chat-links/queries";
import { useMonitorControls } from "@/app/(app)/(chat)/components/session-details/job-monitor-details";
import { chatJobsQueryKeys } from "@/lib/services/jobs/queries";
import type {
  LiveMessage,
  RunMessage,
  RunProgressMessage,
  RunUpdatedMessage,
} from "@/lib/services/live/live-messages";
import { useChatSchedules } from "@/lib/services/schedules/queries";
import { jsonResponse, stubFetch } from "@/lib/test-support/fetch-stub";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

import { ActiveRunsProvider, useActiveRuns } from "./active-runs-context";
import {
  LiveUpdatesProvider,
  useOptionalLiveUpdates,
} from "./live-updates-context";

const chatId = "11111111-1111-4111-8111-111111111111";
const runId = "22222222-2222-4222-8222-222222222222";

/** Minimal WebSocket stand-in the provider drives through its handlers. */
class FakeWebSocket {
  static instances: Array<FakeWebSocket> = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  closed = false;

  constructor(readonly url: string) {
    FakeWebSocket.instances.push(this);
  }

  close() {
    this.closed = true;
  }

  serverOpen() {
    act(() => this.onopen?.());
  }

  serverSend(frame: string) {
    act(() => this.onmessage?.({ data: frame }));
  }

  serverClose(code = 1006) {
    act(() => this.onclose?.({ code }));
  }
}

const latestSocket = () => {
  const socket = FakeWebSocket.instances.at(-1);

  if (!socket) throw new Error("no socket opened");

  return socket;
};

function ConnectionProbe() {
  const live = useOptionalLiveUpdates();
  const [received, setReceived] = useState<Array<RunMessage>>([]);
  const subscribe = live?.subscribeRunMessages;
  useEffect(
    () => subscribe?.((message) => setReceived((all) => [...all, message])),
    [subscribe],
  );

  return (
    <div>
      <span data-testid="connected">{String(live?.connected)}</span>
      <span data-testid="progress">
        {received
          .map((m) =>
            m.type === "run.progress" ? `${m.phase}:${m.step}` : m.run.status,
          )
          .join(",")}
      </span>
    </div>
  );
}

function RunsProbe() {
  const {
    activeChatIds,
    runPhaseByChatId,
    runStatusByChatId,
    unseenRunOutcomes,
  } = useActiveRuns();

  return (
    <div>
      <span data-testid="completed">
        {String(unseenRunOutcomes.has(chatId))}
      </span>
      <span data-testid="processing">{String(activeChatIds.has(chatId))}</span>
      <span data-testid="phase">{runPhaseByChatId.get(chatId) ?? "none"}</span>
      <span data-testid="run-status">
        {runStatusByChatId.get(chatId) ?? "none"}
      </span>
    </div>
  );
}

function renderLive(
  children: React.ReactNode,
  checkSession: () => Promise<{ kind: "valid" | "ended" }> = async () => ({
    kind: "ended",
  }),
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  const invalidate = vi.spyOn(queryClient, "invalidateQueries");

  const view = render(
    <QueryClientProvider client={queryClient}>
      <LiveUpdatesProvider checkSession={checkSession}>
        {children}
      </LiveUpdatesProvider>
    </QueryClientProvider>,
  );

  return { queryClient, invalidate, view };
}

const chatUpserted: Extract<LiveMessage, { type: "chat.upserted" }> = {
  type: "chat.upserted",
  chat: {
    workspaceGeneration: 0,
    id: chatId,
    ownerUserId: "user-a",
    title: "Pushed",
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

const runProgress = (
  overrides: Partial<RunProgressMessage>,
): RunProgressMessage => ({
  type: "run.progress",
  runId,
  chatId,
  phase: "thinking",
  step: 1,
  ...overrides,
});

const runUpdated = (
  status: RunUpdatedMessage["run"]["status"],
  overrides: Partial<RunUpdatedMessage["run"]> = {},
): RunUpdatedMessage => ({
  type: "run.updated",
  run: {
    id: runId,
    chatId,
    messageId: null,
    kind: "turn",
    selector: "m",
    modelId: "m",
    permissionMode: "default",
    status,
    error: null,
    quotaWait: null,
    createdAt: "2026-10-16T12:00:00.000Z",
    startedAt: null,
    finishedAt: null,
    ...overrides,
  },
});

const latestRunFixture = (
  overrides: Partial<ChatLatestRunResponse> = {},
): ChatLatestRunResponse => ({
  kind: "turn",
  id: runId,
  messageId: null,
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
  ...overrides,
});

beforeEach(() => {
  FakeWebSocket.instances = [];
  vi.stubGlobal("WebSocket", FakeWebSocket);
  const fetchMock = stubFetch();
  fetchMock.mockImplementation(async (input) => {
    const request = input instanceof Request ? input : new Request(input);
    const { pathname } = new URL(request.url);

    if (pathname === "/api/v1/me/runs") {
      return jsonResponse<Array<ActiveRunResponse>>([]);
    }

    if (pathname.startsWith("/api/v1/runs/")) {
      return jsonResponse(runUpdated("running_model").run);
    }

    throw new Error(`unrouted fetch in test: ${pathname}`);
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("LiveUpdatesProvider", () => {
  it("connects to the live endpoint and refetches owner lists on open", async () => {
    const { invalidate } = renderLive(<ConnectionProbe />);
    expect(latestSocket().url).toMatch(/^ws:\/\/.+\/api\/v1\/live$/);
    expect(screen.getByTestId("connected").textContent).toBe("false");

    latestSocket().serverOpen();

    expect(screen.getByTestId("connected").textContent).toBe("true");
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: activeRunsQueryKeys.all,
    });
  });

  it("writes a pushed chat record into the detail cache", async () => {
    const { queryClient, invalidate } = renderLive(<ConnectionProbe />);
    latestSocket().serverOpen();
    invalidate.mockClear();
    queryClient.setQueryData(chatQueryKeys.infinite(), {
      pages: [[]],
      pageParams: [undefined],
    });

    latestSocket().serverSend(JSON.stringify(chatUpserted));

    expect(
      queryClient.getQueryData(chatQueryKeys.detail(chatId)),
    ).toMatchObject({ title: "Pushed" });
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: chatJobsQueryKeys.chat(chatId),
      exact: true,
    });
    await waitFor(() => {
      expect(invalidate).toHaveBeenCalledWith({
        queryKey: chatLinksQueryKeys.chat(chatId),
        exact: true,
      });
    });
  });

  it("fans run progress out to subscribers and ignores malformed frames", () => {
    renderLive(<ConnectionProbe />);
    latestSocket().serverOpen();

    latestSocket().serverSend("{not json");
    latestSocket().serverSend(JSON.stringify({ type: "run.progress", runId }));
    latestSocket().serverSend(
      JSON.stringify(runProgress({ phase: "tool", step: 2 })),
    );
    latestSocket().serverSend(JSON.stringify(runUpdated("completed")));

    expect(screen.getByTestId("progress").textContent).toBe("tool:2,completed");
  });

  it("reconnects after a session-end close when the current cookie is valid", async () => {
    const checkSession = vi.fn(async () => ({ kind: "valid" as const }));
    renderLive(<ConnectionProbe />, checkSession);
    latestSocket().serverOpen();
    latestSocket().serverClose(4401);

    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(2), {
      timeout: 2000,
    });
    expect(checkSession).toHaveBeenCalledOnce();
  });

  it("reconnects after the socket closes and stops on unmount", async () => {
    const { view } = renderLive(<ConnectionProbe />);
    latestSocket().serverOpen();

    latestSocket().serverClose();
    expect(screen.getByTestId("connected").textContent).toBe("false");
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(2), {
      timeout: 2000,
    });

    view.unmount();
    expect(latestSocket().closed).toBe(true);
  });
});

it("reads the schedules again when a Run of their Chat changes its status", async () => {
  let nextAt = "2026-12-31T07:00:00.000Z";

  stubFetch().mockImplementation(async (input) =>
    jsonResponse(
      new URL(input instanceof Request ? input.url : String(input)).pathname ===
        `/api/v1/chats/${chatId}/schedules`
        ? { items: [{ nextAt }] }
        : [],
    ),
  );

  function SchedulesProbe() {
    const { data } = useChatSchedules(chatId, true);

    return <span data-testid="next">{data?.items[0]?.nextAt}</span>;
  }

  renderLive(<SchedulesProbe />);
  latestSocket().serverOpen();
  await waitFor(() =>
    expect(screen.getByTestId("next").textContent).toBe(nextAt),
  );

  // The schedule fires: its next time is stored together with its Run.
  nextAt = "2027-01-01T07:00:00.000Z";
  latestSocket().serverSend(JSON.stringify(runUpdated("queued")));
  await waitFor(() =>
    expect(screen.getByTestId("next").textContent).toBe(nextAt),
  );
});

describe("useMonitorControls with live updates", () => {
  const POLL_MS = 4000;
  let monitors: Array<ChatMonitorResponse>;
  let reads: number;

  function MonitorsProbe() {
    const { items } = useMonitorControls(chatId, true);

    return (
      <span data-testid="monitors">
        {items.map(({ state }) => state).join(",")}
      </span>
    );
  }

  const renderMonitors = () =>
    renderLive(
      <ActiveRunsProvider>
        <MonitorsProbe />
      </ActiveRunsProvider>,
    );

  /** Lets `ms` of polling elapse and returns the reads it caused. */
  async function readsDuring(ms: number) {
    const before = reads;
    await act(() => vi.advanceTimersByTimeAsync(ms));

    return reads - before;
  }

  const shown = () => screen.getByTestId("monitors").textContent;

  beforeEach(() => {
    vi.useFakeTimers();
    monitors = [];
    reads = 0;
    stubFetch().mockImplementation(async (input) => {
      const { pathname } = new URL(
        input instanceof Request ? input.url : String(input),
      );

      if (pathname.endsWith("/me/runs")) return jsonResponse([]);

      if (pathname !== `/api/v1/chats/${chatId}/monitors`)
        throw new Error(`unrouted fetch in test: ${pathname}`);
      reads += 1;

      return jsonResponse({ items: monitors });
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("polls only while a monitor can change", async () => {
    renderMonitors();
    latestSocket().serverOpen();
    await readsDuring(100);
    expect(await readsDuring(5 * POLL_MS)).toBe(0);

    // A Run started a pull request monitor, which has no job. The change of
    // the Chat at the end of the turn is what announces it.
    monitors = [
      { id: "monitor-1", state: "active", sourceKind: "github_pull_request" },
    ];
    latestSocket().serverSend(JSON.stringify(chatUpserted));
    expect(await readsDuring(100)).toBe(1);
    expect(shown()).toBe("active");
    expect(await readsDuring(2 * POLL_MS)).toBe(2);

    // Settled, but its last batch still waits for a Run.
    monitors = [
      { id: "monitor-1", state: "settled", delayReason: "run_active" },
    ];
    expect(await readsDuring(2 * POLL_MS)).toBe(2);

    monitors = [{ id: "monitor-1", state: "settled", delayReason: null }];
    expect(await readsDuring(POLL_MS)).toBe(1);
    expect(shown()).toBe("settled");
    expect(await readsDuring(5 * POLL_MS)).toBe(0);
  });

  it("reads once when a settled monitor expires", async () => {
    const lifetimeMs = 30 * 60_000;

    const settled: ChatMonitorResponse = {
      id: "monitor-1",
      state: "settled",
      delayReason: null,
      expiresAt: new Date(Date.now() + lifetimeMs).toISOString(),
    };

    monitors = [settled];
    renderMonitors();
    latestSocket().serverOpen();
    await readsDuring(100);
    expect(await readsDuring(lifetimeMs - 1000)).toBe(0);

    monitors = [{ ...settled, state: "expired" }];
    expect(await readsDuring(1000)).toBe(1);
    expect(shown()).toBe("expired");
    expect(await readsDuring(lifetimeMs)).toBe(0);
  });

  it("keeps the normal pace when its clock disagrees with the server's", async () => {
    // Past here, not yet on the server.
    monitors = [
      {
        id: "monitor-1",
        state: "settled",
        delayReason: null,
        expiresAt: new Date(Date.now() - 60_000).toISOString(),
      },
    ];
    renderMonitors();
    latestSocket().serverOpen();
    await readsDuring(100);
    expect(await readsDuring(3 * POLL_MS)).toBe(3);
  });

  it("waits for an expiry beyond the longest browser timer", async () => {
    monitors = [
      {
        id: "monitor-1",
        state: "settled",
        delayReason: null,
        expiresAt: new Date(Date.now() + 60 * 86_400_000).toISOString(),
      },
    ];
    renderMonitors();
    latestSocket().serverOpen();
    await readsDuring(100);
    expect(await readsDuring(5 * POLL_MS)).toBe(0);
  });

  it("polls an empty list while the Chat has a live Run", async () => {
    renderMonitors();
    latestSocket().serverOpen();
    await readsDuring(100);
    expect(await readsDuring(5 * POLL_MS)).toBe(0);

    latestSocket().serverSend(JSON.stringify(runUpdated("running_model")));
    await readsDuring(100);
    expect(await readsDuring(2 * POLL_MS)).toBe(2);

    // The `monitor` tool sends no live message; the owner must be able to stop
    // its monitor before the turn ends.
    monitors = [
      { id: "monitor-1", state: "active", sourceKind: "github_pull_request" },
    ];
    await readsDuring(POLL_MS);
    expect(shown()).toBe("active");

    monitors = [];
    await readsDuring(POLL_MS);
    latestSocket().serverSend(JSON.stringify(runUpdated("completed")));
    await readsDuring(100);
    expect(await readsDuring(5 * POLL_MS)).toBe(0);
  });

  it("polls while disconnected and reads once more on reconnect", async () => {
    renderMonitors();
    await readsDuring(100);
    expect(await readsDuring(2 * POLL_MS)).toBe(2);

    latestSocket().serverOpen();
    expect(await readsDuring(100)).toBe(1);
    expect(await readsDuring(5 * POLL_MS)).toBe(0);
  });
});

describe("ActiveRunsProvider with live updates", () => {
  it("signs in again instead of reconnecting when the session ended", async () => {
    const checkSession = vi.fn(async () => ({ kind: "ended" as const }));
    renderLive(<ConnectionProbe />, checkSession);
    latestSocket().serverOpen();

    latestSocket().serverClose(4401);
    expect(checkSession).toHaveBeenCalledTimes(1);
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(FakeWebSocket.instances).toHaveLength(1);
  });

  it("tracks a run started elsewhere, shows its phase, and clears it at a terminal status", async () => {
    renderLive(
      <ActiveRunsProvider>
        <RunsProbe />
      </ActiveRunsProvider>,
    );
    latestSocket().serverOpen();

    latestSocket().serverSend(JSON.stringify(runUpdated("running_model")));
    latestSocket().serverSend(
      JSON.stringify(runProgress({ phase: "writing" })),
    );
    await waitFor(() =>
      expect(screen.getByTestId("processing").textContent).toBe("true"),
    );
    expect(screen.getByTestId("phase").textContent).toBe("writing");
    expect(screen.getByTestId("run-status").textContent).toBe("running_model");

    latestSocket().serverSend(JSON.stringify(runUpdated("awaiting_jobs")));
    await waitFor(() =>
      expect(screen.getByTestId("run-status").textContent).toBe(
        "awaiting_jobs",
      ),
    );

    latestSocket().serverSend(JSON.stringify(runUpdated("completed")));
    expect(screen.getByTestId("phase").textContent).toBe("none");
    await waitFor(() =>
      expect(screen.getByTestId("processing").textContent).toBe("false"),
    );
  });

  /** An open Chat that read the host message of its live Run before Stead
   *  stored `notice` on it. The next read answers when `release` is called. */
  function openUnsentHostMessage(notice: ChatMessageResponse["parts"][number]) {
    const { queryClient } = renderLive(
      <ActiveRunsProvider>
        <RunsProbe />
      </ActiveRunsProvider>,
    );

    // A new connection reads every list again, so the Chat opens after it.
    latestSocket().serverOpen();

    const historyWith = (parts: ChatMessageResponse["parts"]) => ({
      pages: [
        {
          messages: [
            rawChatMessage({
              id: "m2",
              seq: 2,
              role: "user",
              host: true,
              parts,
            }),
          ],
          compaction: null,
          latestRun: latestRunFixture({ messageId: "m2" }),
        },
      ],
      pageParams: [null],
    });

    const queryKey = chatQueryKeys.messages(chatId);

    queryClient.setQueryData(queryKey, historyWith([]));

    let release!: () => void;

    const history = new QueryObserver(queryClient, {
      queryKey,
      queryFn: () =>
        new Promise<ReturnType<typeof historyWith>>((resolve) => {
          release = () => resolve(historyWith([notice]));
        }),
      staleTime: Infinity,
    });

    onTestFinished(history.subscribe(() => {}));

    return {
      page: () => history.getCurrentResult().data?.pages[0],
      release: () => release(),
    };
  }

  const jobNotice = {
    ...chatMessageItem,
    data: {
      ...chatMessageItem.data,
      producer: "job",
      payload: { locator: "job://bash-7", state: "succeeded" },
    },
  };

  it.each([
    ["Chat-to-Chat message", chatMessageItem],
    ["job notice", jobNotice],
  ])("shows a delivered %s while its Run is live", async (_label, notice) => {
    const { page, release } = openUnsentHostMessage(notice);

    latestSocket().serverSend(JSON.stringify(runProgress({ step: 1 })));
    release();

    await waitFor(() =>
      expect(page()?.messages).toMatchObject([{ id: "m2", parts: [notice] }]),
    );
  });

  it("keeps a quota wait that arrives while a progress read is pending", async () => {
    const { page, release } = openUnsentHostMessage(chatMessageItem);

    const quotaWait: NonNullable<ChatLatestRunResponse["quotaWait"]> = {
      failureClass: "quota_exhausted",
      resetsAt: "2026-11-20T12:00:00.000Z",
      wakeAt: "2026-11-20T12:01:00.000Z",
    };

    latestSocket().serverSend(JSON.stringify(runProgress({ step: 1 })));
    latestSocket().serverSend(
      JSON.stringify(runUpdated("awaiting_quota", { quotaWait })),
    );
    // The snapshot of this read says that the Run still executes.
    release();

    await waitFor(() =>
      expect(page()).toMatchObject({
        messages: [{ parts: [chatMessageItem] }],
        latestRun: { status: "awaiting_quota", quotaWait },
      }),
    );
  });

  it("reads no Run whose record the socket just delivered", async () => {
    const fetchMock = stubFetch();
    fetchMock.mockImplementation(async (input) =>
      jsonResponse(
        String(input instanceof Request ? input.url : input).includes(
          "/me/runs",
        )
          ? []
          : runUpdated("running_model").run,
      ),
    );
    renderLive(
      <ActiveRunsProvider>
        <RunsProbe />
      </ActiveRunsProvider>,
    );
    latestSocket().serverOpen();

    // Untracked here: started elsewhere, or untracked when its stream ended.
    latestSocket().serverSend(JSON.stringify(runUpdated("running_model")));
    await waitFor(() =>
      expect(screen.getByTestId("run-status").textContent).toBe(
        "running_model",
      ),
    );
    latestSocket().serverSend(JSON.stringify(runUpdated("completed")));
    await waitFor(() =>
      expect(screen.getByTestId("processing").textContent).toBe("false"),
    );

    const requested = fetchMock.mock.calls.map(([input]) =>
      String(input instanceof Request ? input.url : input),
    );

    expect(requested.filter((url) => url.includes("/api/v1/runs/"))).toEqual(
      [],
    );
  });

  it("updates the cached latest run through quota wait, wake, and failure", () => {
    const { queryClient } = renderLive(
      <ActiveRunsProvider>
        <RunsProbe />
      </ActiveRunsProvider>,
    );

    const latestRun: ChatLatestRunResponse = {
      kind: "turn",
      id: runId,
      messageId: null,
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

    queryClient.setQueryData(chatQueryKeys.messages(chatId), {
      pages: [{ messages: [], compaction: null, latestRun }],
      pageParams: [null],
    });
    const targetKey = chatQueryKeys.targetMessages(chatId, 17);
    queryClient.setQueryData(
      targetKey,
      queryClient.getQueryData(chatQueryKeys.messages(chatId)),
    );

    const latest = () =>
      queryClient.getQueryData<{
        pages: Array<{ latestRun: ChatLatestRunResponse }>;
      }>(chatQueryKeys.messages(chatId))?.pages[0]?.latestRun;

    latestSocket().serverOpen();
    latestSocket().serverSend(
      JSON.stringify(
        runUpdated("awaiting_quota", {
          quotaWait: {
            failureClass: "quota_exhausted",
            resetsAt: "2026-11-20T12:00:00.000Z",
            wakeAt: "2026-11-20T12:01:00.000Z",
          },
        }),
      ),
    );
    expect(
      queryClient.getQueryData(activeRunsQueryKeys.run(runId)),
    ).toMatchObject({
      status: "awaiting_quota",
      quotaWait: { failureClass: "quota_exhausted" },
    });
    expect(latest()).toMatchObject({
      status: "awaiting_quota",
      quotaWait: { failureClass: "quota_exhausted" },
      errorCode: null,
      errorResetsAt: null,
    });
    expect(queryClient.getQueryData(targetKey)).toEqual(
      queryClient.getQueryData(chatQueryKeys.messages(chatId)),
    );

    latestSocket().serverSend(JSON.stringify(runUpdated("queued")));
    expect(
      queryClient.getQueryData(activeRunsQueryKeys.run(runId)),
    ).toMatchObject({ status: "queued", quotaWait: null });
    expect(latest()).toMatchObject({
      status: "queued",
      quotaWait: null,
      errorCode: null,
      errorResetsAt: null,
    });
    latestSocket().serverSend(
      JSON.stringify(
        runUpdated("failed", {
          chatId: "33333333-3333-4333-8333-333333333333",
          error: { code: "other", resetsAt: 1_900_000_000_001 },
        }),
      ),
    );
    expect(latest()).toMatchObject({
      status: "queued",
      quotaWait: null,
      errorCode: null,
      errorResetsAt: null,
    });

    latestSocket().serverSend(
      JSON.stringify(
        runUpdated("failed", {
          error: {
            code: "quota_exhausted",
            message: "The provider's weekly usage limit was reached.",
            resetsAt: 1_900_000_000_000,
          },
        }),
      ),
    );
    expect(
      queryClient.getQueryData(activeRunsQueryKeys.run(runId)),
    ).toMatchObject({ status: "failed", quotaWait: null });
    expect(latest()).toMatchObject({
      status: "failed",
      quotaWait: null,
      error: "The provider's weekly usage limit was reached.",
      errorCode: "quota_exhausted",
      errorResetsAt: 1_900_000_000_000,
    });
    expect(queryClient.getQueryData(targetKey)).toEqual(
      queryClient.getQueryData(chatQueryKeys.messages(chatId)),
    );
  });
  it.each([false, true])(
    "keeps a newer quota update after a late history read (previous Run: %s)",
    async (returnsPreviousRun) => {
      const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });

      const key = chatQueryKeys.messages(chatId);

      const oldHistory = {
        pages: [
          {
            messages: [],
            compaction: null,
            latestRun: latestRunFixture({
              id: "previous",
              status: "completed",
            }),
          },
        ],
        pageParams: [null],
      };

      const queuedHistory = {
        ...oldHistory,
        pages: [
          {
            messages: [],
            compaction: null,
            latestRun: latestRunFixture({ status: "queued" }),
          },
        ],
      };

      let resolveSnapshot!: (value: typeof queuedHistory) => void;

      const snapshot = new Promise<typeof queuedHistory>((resolve) => {
        resolveSnapshot = resolve;
      });

      queryClient.setQueryData(key, oldHistory);

      let reads = 0;

      const observer = new QueryObserver(queryClient, {
        queryKey: key,
        queryFn: () =>
          ++reads === 1 ? snapshot : Promise.resolve(queuedHistory),
        staleTime: Infinity,
      });

      const unsubscribe = observer.subscribe(() => undefined);

      const quotaWait: NonNullable<ChatLatestRunResponse["quotaWait"]> = {
        failureClass: "quota_exhausted",
        resetsAt: "2026-11-20T12:00:00.000Z",
        wakeAt: "2026-11-20T12:01:00.000Z",
      };

      try {
        const update = runUpdated("awaiting_quota", { quotaWait }).run;

        queryClient.setQueryData(activeRunsQueryKeys.run(runId), update);
        syncRunHistory(queryClient, chatId, update);
        resolveSnapshot(returnsPreviousRun ? oldHistory : queuedHistory);
        await waitFor(() =>
          expect(queryClient.getQueryData(key)).toMatchObject({
            pages: [
              { latestRun: { id: runId, status: "awaiting_quota", quotaWait } },
            ],
          }),
        );
      } finally {
        resolveSnapshot(queuedHistory);
        unsubscribe();
      }
    },
  );

  it.each([
    [
      "a completed Run",
      latestRunFixture({
        id: "55555555-5555-4555-8555-555555555555",
        status: "completed",
      }),
    ],
    ["no latest Run", null],
  ] as const)(
    "invalidates history for a live Run replacing %s",
    (_label, latestRun) => {
      const { queryClient } = renderLive(
        <ActiveRunsProvider>
          <RunsProbe />
        </ActiveRunsProvider>,
      );

      const messagesKey = chatQueryKeys.messages(chatId);
      const targetKey = chatQueryKeys.targetMessages(chatId, 17);
      latestSocket().serverOpen();

      const history = {
        pages: [
          {
            messages: [],
            compaction: null,
            latestRun,
          },
        ],
        pageParams: [null],
      };

      queryClient.setQueryData(messagesKey, history);
      queryClient.setQueryData(targetKey, history);

      latestSocket().serverSend(
        JSON.stringify(
          runUpdated("awaiting_quota", {
            quotaWait: {
              failureClass: "quota_exhausted",
              resetsAt: "2026-11-20T12:00:00.000Z",
              wakeAt: "2026-11-20T12:01:00.000Z",
            },
          }),
        ),
      );

      expect(
        queryClient.getQueryData(activeRunsQueryKeys.run(runId)),
      ).toMatchObject({ status: "awaiting_quota" });
      expect(queryClient.getQueryState(messagesKey)?.isInvalidated).toBe(true);
      expect(queryClient.getQueryState(targetKey)?.isInvalidated).toBe(true);
      // The live frame is not a complete latest-history record: keep the cached
      // content until the authoritative refetch resolves, rather than writing
      // an incomplete Run over it.
      expect(queryClient.getQueryData(messagesKey)).toBe(history);
      expect(queryClient.getQueryData(targetKey)).toBe(history);
    },
  );

  it("clears a live quota wait when the run completes without queuing", () => {
    const { queryClient } = renderLive(
      <ActiveRunsProvider>
        <RunsProbe />
      </ActiveRunsProvider>,
    );

    const completedChatId = "33333333-3333-4333-8333-333333333333";
    const completedRunId = "44444444-4444-4444-8444-444444444444";
    queryClient.setQueryData(chatQueryKeys.messages(completedChatId), {
      pages: [
        {
          messages: [],
          compaction: null,
          latestRun: {
            kind: "turn",
            id: completedRunId,
            messageId: null,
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
          },
        },
      ],
      pageParams: [null],
    });

    const latest = () =>
      queryClient.getQueryData<{
        pages: Array<{ latestRun: ChatLatestRunResponse }>;
      }>(chatQueryKeys.messages(completedChatId))?.pages[0]?.latestRun;

    latestSocket().serverOpen();
    latestSocket().serverSend(
      JSON.stringify(
        runUpdated("awaiting_quota", {
          id: completedRunId,
          chatId: completedChatId,
          quotaWait: {
            failureClass: "rate_limited",
            resetsAt: "2026-11-20T12:00:00.000Z",
            wakeAt: "2026-11-20T12:01:00.000Z",
          },
        }),
      ),
    );
    latestSocket().serverSend(
      JSON.stringify(
        runUpdated("completed", {
          id: completedRunId,
          chatId: completedChatId,
        }),
      ),
    );
    expect(
      queryClient.getQueryData(activeRunsQueryKeys.run(completedRunId)),
    ).toMatchObject({ status: "completed", quotaWait: null });

    expect(latest()).toMatchObject({
      status: "completed",
      quotaWait: null,
      errorCode: null,
      errorResetsAt: null,
    });
  });

  it("drops live phases while disconnected", () => {
    renderLive(
      <ActiveRunsProvider>
        <RunsProbe />
      </ActiveRunsProvider>,
    );
    latestSocket().serverOpen();
    latestSocket().serverSend(JSON.stringify(runProgress({ phase: "tool" })));
    expect(screen.getByTestId("phase").textContent).toBe("tool");

    latestSocket().serverClose();
    expect(screen.getByTestId("phase").textContent).toBe("none");
  });

  it("does not restore a phase from before the disconnect after reconnecting", async () => {
    renderLive(
      <ActiveRunsProvider>
        <RunsProbe />
      </ActiveRunsProvider>,
    );
    latestSocket().serverOpen();
    latestSocket().serverSend(JSON.stringify(runProgress({ phase: "tool" })));
    latestSocket().serverClose();
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(2), {
      timeout: 2000,
    });

    latestSocket().serverOpen();
    expect(screen.getByTestId("phase").textContent).toBe("none");
  });

  it("notifies the completion of a run whose first message is already terminal", async () => {
    renderLive(
      <ActiveRunsProvider>
        <RunsProbe />
      </ActiveRunsProvider>,
    );
    latestSocket().serverOpen();

    latestSocket().serverSend(JSON.stringify(runUpdated("completed")));

    await waitFor(() =>
      expect(screen.getByTestId("completed").textContent).toBe("true"),
    );
    expect(screen.getByTestId("processing").textContent).toBe("false");
  });
});
