// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";

import { toast } from "@workspace/ui/components/sonner";

import {
  clearQuietHours,
  quietHoursMutationKeys,
  setQuietHours,
  useClearQuietHoursMutation,
  useSetQuietHoursMutation,
} from "./mutations";
import { quietHoursQueryKeys } from "./queries";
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

// No module mocking: `stubFetch` replaces globalThis.fetch, so the generated
// endpoint, the authenticated-fetch policy and the request body run for real.
let fetchMock: Mock<typeof fetch>;

const stored = { window: { startMinute: 1380, endMinute: 420 } };
const replacement = { startMinute: 1320, endMinute: 360 };

beforeEach(() => {
  fetchMock = stubFetch();
  vi.spyOn(toast, "success").mockReturnValue("");
  vi.spyOn(toast, "error").mockReturnValue("");
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("quiet-hours mutation transport", () => {
  it("PUTs both bounds to the caller's endpoint", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ window: replacement }));

    await setQuietHours(replacement);

    const request = requestFromCall(fetchMock);
    expect(request.method).toBe("PUT");
    expect(new URL(request.url).pathname).toBe("/api/v1/me/quiet-hours");
    expect(request.credentials).toBe("include");
    await expect(request.json()).resolves.toEqual(replacement);
  });

  it("DELETEs the window", async () => {
    fetchMock.mockResolvedValue(emptyResponse(204));

    await clearQuietHours();

    const request = requestFromCall(fetchMock);
    expect(request.method).toBe("DELETE");
    expect(new URL(request.url).pathname).toBe("/api/v1/me/quiet-hours");
  });
});

describe("useSetQuietHoursMutation", () => {
  it("patches the window optimistically under one scope", async () => {
    // Never settles: the patch is observable before any response.
    fetchMock.mockReturnValue(new Promise(() => {}));
    const queryClient = newTestQueryClient();
    const cancelQueries = vi.spyOn(queryClient, "cancelQueries");
    queryClient.setQueryData(quietHoursQueryKeys.mine(), { window: null });

    const { result } = renderHook(() => useSetQuietHoursMutation(), {
      wrapper: wrapperWithClient(queryClient),
    });

    result.current.mutate(replacement);

    await waitFor(() => {
      expect(queryClient.getQueryData(quietHoursQueryKeys.mine())).toEqual({
        window: replacement,
      });
    });
    expect(cancelQueries).toHaveBeenCalledWith({
      queryKey: quietHoursQueryKeys.mine(),
    });
    expect(queryClient.getMutationCache().getAll()[0]?.options.scope).toEqual({
      id: "quiet-hours",
    });
    expect(quietHoursMutationKeys.set()).toEqual([
      "quiet-hours",
      "mutations",
      "set",
    ]);
  });

  it("rolls back, invalidates, and toasts after a failed save", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 500 }));
    const queryClient = newTestQueryClient();
    const invalidateQueries = vi.spyOn(queryClient, "invalidateQueries");
    queryClient.setQueryData(quietHoursQueryKeys.mine(), stored);

    const { result } = renderHook(() => useSetQuietHoursMutation(), {
      wrapper: wrapperWithClient(queryClient),
    });

    result.current.mutate(replacement);

    await waitFor(() => expect(result.current.isError).toBe(true));

    expect(queryClient.getQueryData(quietHoursQueryKeys.mine())).toEqual(
      stored,
    );
    expect(invalidateQueries).toHaveBeenCalledWith({
      queryKey: quietHoursQueryKeys.mine(),
    });
    expect(toast.error).toHaveBeenCalledWith("Couldn't update quiet hours");
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("keeps a later queued edit when an earlier one fails", async () => {
    const later = { startMinute: 1260, endMinute: 300 };
    let resolveLater: (response: Response) => void = () => {};

    fetchMock
      .mockResolvedValueOnce(new Response(null, { status: 500 }))
      .mockImplementationOnce(
        () => new Promise((resolve) => (resolveLater = resolve)),
      );
    const queryClient = newTestQueryClient();
    queryClient.setQueryData(quietHoursQueryKeys.mine(), stored);

    const { result } = renderHook(
      () => ({
        first: useSetQuietHoursMutation(),
        second: useSetQuietHoursMutation(),
      }),
      { wrapper: wrapperWithClient(queryClient) },
    );

    result.current.first.mutate(replacement);
    result.current.second.mutate(later);

    await waitFor(() => expect(result.current.first.isError).toBe(true));

    expect(queryClient.getQueryData(quietHoursQueryKeys.mine())).toEqual({
      window: later,
    });

    resolveLater(jsonResponse({ window: later }));
    await waitFor(() => expect(result.current.second.isSuccess).toBe(true));
  });

  it("invalidates and toasts after a successful save", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ window: replacement }));
    const queryClient = newTestQueryClient();
    const invalidateQueries = vi.spyOn(queryClient, "invalidateQueries");

    const { result } = renderHook(() => useSetQuietHoursMutation(), {
      wrapper: wrapperWithClient(queryClient),
    });

    result.current.mutate(replacement);

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(invalidateQueries).toHaveBeenCalledWith({
      queryKey: quietHoursQueryKeys.mine(),
    });
    expect(toast.success).toHaveBeenCalledWith("Quiet hours updated");
  });
});

describe("useClearQuietHoursMutation", () => {
  it("clears the window optimistically, and restores it on failure", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 500 }));
    const queryClient = newTestQueryClient();
    queryClient.setQueryData(quietHoursQueryKeys.mine(), stored);

    const { result } = renderHook(() => useClearQuietHoursMutation(), {
      wrapper: wrapperWithClient(queryClient),
    });

    result.current.mutate();

    await waitFor(() => expect(result.current.isError).toBe(true));

    expect(requestFromCall(fetchMock).method).toBe("DELETE");
    expect(queryClient.getQueryData(quietHoursQueryKeys.mine())).toEqual(
      stored,
    );
    expect(toast.error).toHaveBeenCalledWith("Couldn't update quiet hours");
  });

  it("holds { window: null } in the cache while the delete is in flight", async () => {
    fetchMock.mockReturnValue(new Promise(() => {}));
    const queryClient = newTestQueryClient();
    queryClient.setQueryData(quietHoursQueryKeys.mine(), stored);

    const { result } = renderHook(() => useClearQuietHoursMutation(), {
      wrapper: wrapperWithClient(queryClient),
    });

    result.current.mutate();

    await waitFor(() => {
      expect(queryClient.getQueryData(quietHoursQueryKeys.mine())).toEqual({
        window: null,
      });
    });
  });
});
