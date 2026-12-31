// @vitest-environment jsdom

import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi, type Mock } from "vitest";

import {
  emptyResponse,
  jsonResponse,
  requestFromCall,
  stubFetch,
} from "../../test-support/fetch-stub";
import {
  newTestQueryClient,
  wrapperWithClient,
} from "../../test-support/query-client";
import {
  schedulesQueryKeys,
  useChatSchedules,
  useScheduleChanges,
  useSchedulesQuery,
} from "./queries";
import { ARCHIVED_ANSWER, weekdayReport } from "./schedule-fixtures";

let fetchMock: Mock<typeof fetch>;

beforeEach(() => {
  fetchMock = stubFetch();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderChanges() {
  const client = newTestQueryClient();

  for (const queryKey of [
    schedulesQueryKeys.chat("chat-1"),
    schedulesQueryKeys.mine(),
  ])
    client.setQueryData(queryKey, { items: [weekdayReport] });

  const { result } = renderHook(() => useScheduleChanges(), {
    wrapper: wrapperWithClient(client),
  });

  const stale = () =>
    [
      ["schedules", "chat", "chat-1"],
      ["schedules", "mine"],
    ].map((queryKey) => client.getQueryState(queryKey)?.isInvalidated);

  return { result, stale };
}

it("reads one Chat's list and the owner's list from their routes", async () => {
  fetchMock.mockImplementation(async () =>
    jsonResponse({ items: [weekdayReport] }),
  );

  const { result } = renderHook(
    () => [useChatSchedules("chat-1", true), useSchedulesQuery()] as const,
    { wrapper: wrapperWithClient(newTestQueryClient()) },
  );

  await waitFor(() => {
    expect(result.current.map(({ data }) => data?.items)).toEqual([
      [weekdayReport],
      [weekdayReport],
    ]);
  });
  expect(
    [0, 1].map(
      (call) => new URL(requestFromCall(fetchMock, call).url).pathname,
    ),
  ).toEqual(["/api/v1/chats/chat-1/schedules", "/api/v1/schedules"]);
});

it("reads no list of a Chat whose details are closed", () => {
  renderHook(() => useChatSchedules("chat-1", false), {
    wrapper: wrapperWithClient(newTestQueryClient()),
  });

  expect(fetchMock).not.toHaveBeenCalled();
});

it.each([
  ["pause" as const, "PATCH", '{"paused":true}'],
  ["resume" as const, "PATCH", '{"paused":false}'],
  ["delete" as const, "DELETE", ""],
])("sends a %s and reads both lists again", async (action, method, body) => {
  fetchMock.mockResolvedValue(
    action === "delete" ? emptyResponse() : jsonResponse(weekdayReport),
  );
  const { result, stale } = renderChanges();

  act(() => result.current.change({ id: "s-1", action }));
  await waitFor(() => expect(stale()).toEqual([true, true]));

  const request = requestFromCall(fetchMock);

  expect(request.method).toBe(method);
  expect(new URL(request.url).pathname).toBe("/api/v1/schedules/s-1");
  expect(await request.text()).toBe(body);
  expect(result.current.failure).toBeUndefined();
});

it("reports the API's sentence, and still reads the lists again", async () => {
  fetchMock.mockResolvedValue(jsonResponse(ARCHIVED_ANSWER, 409));
  const { result, stale } = renderChanges();

  act(() => result.current.change({ id: "s-1", action: "resume" }));
  await waitFor(() => {
    expect(result.current.failure).toEqual({
      id: "s-1",
      action: "resume",
      message:
        "A schedule cannot resume in an archived Chat. Unarchive the Chat first.",
    });
  });
  expect(stale()).toEqual([true, true]);
});

it("takes a schedule that is gone already as deleted", async () => {
  fetchMock.mockResolvedValue(jsonResponse({ message: "Not found" }, 404));
  const { result, stale } = renderChanges();

  act(() => result.current.change({ id: "s-1", action: "delete" }));
  await waitFor(() => expect(stale()).toEqual([true, true]));
  expect(result.current.failure).toBeUndefined();
});

it("drops a first read that a change overtook", async () => {
  const paused = { ...weekdayReport, pausedAt: "2026-12-31T09:00:00.000Z" };
  let answerFirst: (response: Response) => void = () => undefined;

  fetchMock.mockReturnValueOnce(
    new Promise<Response>((resolve) => {
      answerFirst = resolve;
    }),
  );

  const { result } = renderHook(
    () => ({ list: useSchedulesQuery(), changes: useScheduleChanges() }),
    { wrapper: wrapperWithClient(newTestQueryClient()) },
  );

  await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
  fetchMock.mockImplementation(async (_input, init) =>
    jsonResponse(init?.method === "PATCH" ? paused : { items: [paused] }),
  );
  act(() => result.current.changes.change({ id: "s-1", action: "pause" }));
  await waitFor(() => expect(result.current.changes.pending).toBe(false));
  answerFirst(jsonResponse({ items: [weekdayReport] }));

  await waitFor(() =>
    expect(result.current.list.data?.items).toEqual([paused]),
  );
});
