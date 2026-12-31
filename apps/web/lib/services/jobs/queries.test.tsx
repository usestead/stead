// @vitest-environment jsdom

import * as React from "react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import {
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import { chatQueryKeys } from "../chat/queries";

import { useChatDeliveries } from "../chat/deliveries";
import {
  useChatJobs,
  useChatMonitors,
  useStopChatMonitor,
  useStopChatJobs,
} from "./queries";
import { jsonResponse, stubFetch } from "../../test-support/fetch-stub";

let fetchMock: Mock<typeof fetch>;

beforeEach(() => {
  fetchMock = stubFetch();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderJobsHook<T, Props = undefined>(
  useHook: (props: Props) => T,
  initialProps?: Props,
) {
  const queryClient = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  });

  return {
    ...renderHook(useHook, {
      initialProps,
      wrapper: ({ children }: { children: React.ReactNode }) => (
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      ),
    }),
    queryClient,
  };
}

const renderStop = () => renderJobsHook(useStopChatJobs);

it("refreshes composer notices after stopping a monitor without live updates", async () => {
  const ordinary = { id: "settlement", producer: "job" };
  const monitor = { id: "progress", producer: "monitor" };
  let stopped = false;

  fetchMock.mockImplementation(async (input) => {
    const url = input instanceof Request ? input.url : String(input);

    if (url.endsWith("/monitors/monitor-1")) {
      stopped = true;

      return new Response(null, { status: 204 });
    }

    if (url.endsWith("/deliveries")) {
      return jsonResponse(
        {
          items: stopped ? [ordinary] : [ordinary, monitor],
          paused: false,
        },
        200,
      );
    }

    throw new Error(`Unexpected request: ${url}`);
  });

  const { result } = renderJobsHook(() => ({
    stop: useStopChatMonitor(),
    pending: useChatDeliveries("chat-1", true).items,
  }));

  await waitFor(() =>
    expect(result.current.pending).toEqual([ordinary, monitor]),
  );
  result.current.stop.mutate({ chatId: "chat-1", id: "monitor-1" });
  await waitFor(() => expect(result.current.pending).toEqual([ordinary]));
});

it("resumes an offline monitor stop in the original Chat after navigation", async () => {
  const wasOnline = onlineManager.isOnline();
  onlineManager.setOnline(false);
  fetchMock.mockResolvedValue(new Response(null, { status: 204 }));

  try {
    const { result, rerender, queryClient } = renderJobsHook(
      ({ chatId }) => {
        const mutation = useStopChatMonitor();

        return {
          ...mutation,
          stop: (id: string) => mutation.mutate({ chatId, id }),
        };
      },
      { chatId: "chat-1" },
    );

    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    result.current.stop("monitor-1");
    await waitFor(() => expect(result.current.isPaused).toBe(true));
    expect(fetchMock).not.toHaveBeenCalled();

    rerender({ chatId: "chat-2" });
    onlineManager.setOnline(true);
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(fetchMock).toHaveBeenCalledOnce();
    const [input] = fetchMock.mock.calls[0]!;
    const url = input instanceof Request ? input.url : String(input);
    expect(url).toMatch(/\/chats\/chat-1\/monitors\/monitor-1$/);
    expect(invalidate.mock.calls).toEqual([
      [{ queryKey: ["chat-monitors", "chat-1"] }],
      [{ queryKey: chatQueryKeys.deliveries("chat-1") }],
    ]);
  } finally {
    onlineManager.setOnline(wasOnline);
  }
});

/** Answers each job's stop by the id at the end of its URL. */
function answerStops(statusByJob: Record<string, number>) {
  fetchMock.mockImplementation((input) => {
    const url = input instanceof Request ? input.url : String(input);
    const jobId = url.split("/").at(-1) ?? "";

    const status = statusByJob[jobId] ?? 200;

    const body =
      status < 400 ? {} : { message: `Refused with ${String(status)}.` };

    return Promise.resolve(jsonResponse(body, status));
  });
}

describe("polling without a live connection", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    {
      list: "jobs",
      useList: () => void useChatJobs("chat-1", true),
    },
    {
      list: "monitors",
      useList: () => void useChatMonitors("chat-1", true, false),
    },
  ])(
    "slows the $list poll while its reads fail and resumes after one succeeds",
    async ({ useList }) => {
      let failing = false;
      fetchMock.mockImplementation(async () =>
        failing
          ? jsonResponse({ message: "Unavailable" }, 503)
          : jsonResponse({ items: [] }),
      );

      const readsDuring = async (seconds: number) => {
        const before = fetchMock.mock.calls.length;
        await act(() => vi.advanceTimersByTimeAsync(seconds * 1000));

        return fetchMock.mock.calls.length - before;
      };

      renderJobsHook(useList);
      await readsDuring(0.1);
      expect(await readsDuring(8)).toBe(2);

      // The next poll and its retries after 1, 2 and 4 seconds.
      failing = true;
      expect(await readsDuring(11)).toBe(4);
      expect(await readsDuring(29)).toBe(0);

      failing = false;
      expect(await readsDuring(1)).toBe(1);
      expect(await readsDuring(8)).toBe(2);
    },
  );
});

describe("useStopChatJobs", () => {
  it("names each job whose stop failed, and only those", async () => {
    answerStops({ "job-2": 503 });
    const { result } = renderStop();

    result.current.mutate({ chatId: "chat-1", jobIds: ["job-1", "job-2"] });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(Object.keys(result.current.failures)).toEqual(["job-2"]);
    // The tooltip carries the API's own sentence, not the request line.
    expect(result.current.failures["job-2"]).toBe("Refused with 503.");
  });

  it("does not report a job that settled before its stop arrived", async () => {
    answerStops({ "job-1": 409 });
    const { result } = renderStop();

    result.current.mutate({ chatId: "chat-1", jobIds: ["job-1"] });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.failures).toEqual({});
  });

  it("keeps a job's failure through a stop of another job, until that job's own retry", async () => {
    answerStops({ "job-1": 503 });
    const { result } = renderStop();

    result.current.mutate({ chatId: "chat-1", jobIds: ["job-1"] });
    await waitFor(() =>
      expect(result.current.failures).toHaveProperty("job-1"),
    );

    result.current.mutate({ chatId: "chat-1", jobIds: ["job-2"] });
    await waitFor(() =>
      expect(result.current.variables?.jobIds).toEqual(["job-2"]),
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(Object.keys(result.current.failures)).toEqual(["job-1"]);

    answerStops({});
    result.current.mutate({ chatId: "chat-1", jobIds: ["job-1"] });
    await waitFor(() => expect(result.current.failures).toEqual({}));
  });
});
