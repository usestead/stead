// @vitest-environment jsdom
import {
  QueryClient,
  QueryClientProvider,
  useInfiniteQuery,
} from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";

import { useLoadOlderMessages } from "./use-load-older-messages";

const KEY = ["messages"];
const LAST_PAGE = 2;

type Answer = { resolve: () => void; reject: () => void };

/** The history query over pages 0 (newest) to 2, whose reads the test answers. */
async function renderHistory() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  const reads: Array<{ page: number } & Answer> = [];

  const queryFn = ({
    pageParam,
    signal,
  }: {
    pageParam: number;
    signal: AbortSignal;
  }) =>
    new Promise<number>((resolve, reject) => {
      signal.addEventListener("abort", () => reject(new Error("cancelled")));
      reads.push({
        page: pageParam,
        resolve: () => resolve(pageParam),
        reject: () => reject(new Error("offline")),
      });
    });

  const { result } = renderHook(
    () => {
      const query = useInfiniteQuery({
        queryKey: KEY,
        queryFn,
        initialPageParam: 0,
        getNextPageParam: (page) => (page < LAST_PAGE ? page + 1 : undefined),
        select: ({ pages }) => ({
          messages: pages
            .map((page) => ({
              id: `oldest-of-${page}`,
              role: "user" as const,
              parts: [],
            }))
            .reverse(),
        }),
      });

      return { query, loadOlder: useLoadOlderMessages(query) };
    },
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );

  /** Answers the read at `index` once it was sent, with the page it wants. */
  const answer = async (
    index: number,
    page: number,
    outcome: keyof Answer = "resolve",
  ) => {
    await waitFor(() => expect(reads[index]?.page).toBe(page));
    await act(async () => reads[index]?.[outcome]());
  };

  const oldest = () => result.current.query.data?.messages[0]?.id;

  await answer(0, 0);
  await waitFor(() => expect(oldest()).toBe("oldest-of-0"));

  return { client, result, reads, answer, oldest };
}

afterEach(cleanup);

describe("useLoadOlderMessages", () => {
  it("loads one page for each request", async () => {
    const t = await renderHistory();

    act(() => {
      t.result.current.loadOlder();
      t.result.current.loadOlder();
    });
    await t.answer(1, 1);

    await waitFor(() => expect(t.oldest()).toBe("oldest-of-1"));
    expect(t.reads).toHaveLength(2);
  });

  it("loads the page after a refetch that was in flight", async () => {
    const t = await renderHistory();

    act(() => void t.client.invalidateQueries({ queryKey: KEY }));
    act(() => t.result.current.loadOlder());
    await t.answer(1, 0);
    await t.answer(2, 1);

    await waitFor(() => expect(t.oldest()).toBe("oldest-of-1"));
    expect(t.reads).toHaveLength(3);
  });

  it("loads the page again when an invalidation cancelled it", async () => {
    const t = await renderHistory();

    act(() => t.result.current.loadOlder());
    await waitFor(() => expect(t.reads).toHaveLength(2));
    act(() => void t.client.invalidateQueries({ queryKey: KEY }));
    await t.answer(2, 0);
    await t.answer(3, 1);

    await waitFor(() => expect(t.oldest()).toBe("oldest-of-1"));
    expect(t.reads).toHaveLength(4);
  });

  it("leaves a failed page to the next request", async () => {
    const t = await renderHistory();

    act(() => t.result.current.loadOlder());
    await t.answer(1, 1, "reject");
    await waitFor(() =>
      expect(t.result.current.query.isFetchNextPageError).toBe(true),
    );
    expect(t.reads).toHaveLength(2);

    act(() => t.result.current.loadOlder());
    await t.answer(2, 1);
    await waitFor(() => expect(t.oldest()).toBe("oldest-of-1"));
  });

  it("does not load more after a later refetch", async () => {
    const t = await renderHistory();
    act(() => t.result.current.loadOlder());
    await t.answer(1, 1);
    await waitFor(() => expect(t.oldest()).toBe("oldest-of-1"));

    act(() => void t.client.invalidateQueries({ queryKey: KEY }));
    await t.answer(2, 0);
    await t.answer(3, 1);
    await waitFor(() => expect(t.result.current.query.isFetching).toBe(false));
    expect(t.reads).toHaveLength(4);
  });
});
