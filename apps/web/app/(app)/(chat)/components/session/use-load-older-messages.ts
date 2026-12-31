import { useCallback, useEffect, useRef } from "react";

/** What this needs of the Chat's history query. */
type HistoryQuery = {
  readonly data:
    | { readonly messages: ReadonlyArray<{ id: string }> }
    | undefined;
  readonly fetchNextPage: (options: { cancelRefetch: boolean }) => object;
  readonly hasNextPage: boolean;
  readonly isFetching: boolean;
  readonly isFetchNextPageError: boolean;
};

/**
 * Loads the next older page of a Chat when the reader nears the top.
 *
 * TanStack Query runs one fetch of a query at a time. A request during a
 * refetch joins that refetch and loads no page, and an invalidation cancels a
 * page in flight. The sentinel reports only once while it stays in view, so
 * either case would leave the reader at the top with nothing loading. A request
 * therefore stays open until the oldest message changes. A page that failed
 * ends it, and the reader asks again with the next scroll.
 */
export function useLoadOlderMessages(history: HistoryQuery): () => void {
  const { fetchNextPage, hasNextPage, isFetching, isFetchNextPageError } =
    history;

  const oldestId = history.data?.messages[0]?.id;
  const requestedAt = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (requestedAt.current === undefined || isFetching) return;

    if (
      requestedAt.current !== oldestId ||
      !hasNextPage ||
      isFetchNextPageError
    ) {
      requestedAt.current = undefined;

      return;
    }

    void fetchNextPage({ cancelRefetch: false });
  }, [fetchNextPage, hasNextPage, isFetching, isFetchNextPageError, oldestId]);

  // Repeated requests join the page in flight, not restart it.
  return useCallback(() => {
    requestedAt.current = oldestId;
    void fetchNextPage({ cancelRefetch: false });
  }, [fetchNextPage, oldestId]);
}
