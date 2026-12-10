// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { focusManager, QueryClient } from "@tanstack/react-query";

import {
  fetchQuietHours,
  quietHoursQueryKeys,
  useQuietHoursQuery,
} from "./queries";
import { useSetQuietHoursMutation } from "./mutations";
import {
  jsonResponse,
  requestFromCall,
  stubFetch,
} from "../../test-support/fetch-stub";
import {
  newTestQueryClient,
  wrapperWithClient,
} from "../../test-support/query-client";

// No module mocking: `stubFetch` replaces globalThis.fetch, so the generated
// endpoint, the authenticated-fetch policy, URL construction and JSON parsing
// all run for real.
let fetchMock: Mock<typeof fetch>;

const body = { window: { startMinute: 1380, endMinute: 420 } };

beforeEach(() => {
  fetchMock = stubFetch();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("quiet-hours query keys", () => {
  it("keeps the resource-path keys", () => {
    expect(quietHoursQueryKeys.all).toEqual(["quiet-hours"]);
    expect(quietHoursQueryKeys.mine()).toEqual(["quiet-hours", "me"]);
  });
});

describe("quiet-hours query transport", () => {
  it("fetches the caller's window through the authenticated endpoint", async () => {
    fetchMock.mockResolvedValue(jsonResponse(body));

    await expect(fetchQuietHours()).resolves.toEqual(body);

    const request = requestFromCall(fetchMock);
    expect(request.method).toBe("GET");
    expect(new URL(request.url).pathname).toBe("/api/v1/me/quiet-hours");
    expect(request.credentials).toBe("include");
  });

  it("caches the window under its own key and reports no window as null", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ window: null }));
    const queryClient = newTestQueryClient();

    const { result } = renderHook(() => useQuietHoursQuery(), {
      wrapper: wrapperWithClient(queryClient),
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual({ window: null });
    expect(queryClient.getQueryData(quietHoursQueryKeys.mine())).toEqual({
      window: null,
    });
  });

  it("re-reads the window on return even while the data is fresh", async () => {
    fetchMock.mockImplementation(async () => jsonResponse(body));

    // The app's default: data stays fresh for a minute.
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 60_000 } },
    });

    const updates = () =>
      queryClient.getQueryState(quietHoursQueryKeys.mine())?.dataUpdateCount;

    const { result, unmount } = renderHook(() => useQuietHoursQuery(), {
      wrapper: wrapperWithClient(queryClient),
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.isStale).toBe(false);
    expect(updates()).toBe(1);

    focusManager.setFocused(false);
    focusManager.setFocused(true);

    await waitFor(() => expect(updates()).toBe(2));
    unmount();
    focusManager.setFocused(undefined);
  });

  it("does not re-read the window on return while an edit is pending", async () => {
    const edit = { startMinute: 1320, endMinute: 420 };

    fetchMock
      .mockImplementationOnce(async () => jsonResponse(body))
      .mockImplementationOnce(() => new Promise<Response>(() => {}));

    const queryClient = newTestQueryClient();

    const { result, unmount } = renderHook(
      () => ({ query: useQuietHoursQuery(), save: useSetQuietHoursMutation() }),
      { wrapper: wrapperWithClient(queryClient) },
    );

    await waitFor(() => expect(result.current.query.isSuccess).toBe(true));
    result.current.save.mutate(edit);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));

    // Earlier tests' observers may still fetch on focus, so watch this
    // client's query rather than the shared fetch stub.
    const query = queryClient
      .getQueryCache()
      .find({ queryKey: quietHoursQueryKeys.mine() });

    const refetch = vi.spyOn(query!, "fetch");

    focusManager.setFocused(false);
    focusManager.setFocused(true);
    // The client handles focus after resuming paused mutations, a few ticks on.
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(refetch).not.toHaveBeenCalled();
    expect(queryClient.getQueryData(quietHoursQueryKeys.mine())).toEqual({
      window: edit,
    });
    unmount();
    focusManager.setFocused(undefined);
  });
});
