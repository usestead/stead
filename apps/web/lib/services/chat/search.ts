import { useQuery } from "@tanstack/react-query";

import { searchChats as searchChatsEndpoint } from "../../api/generated/chats/chats";
import { createAuthenticatedBrowserFetch } from "../../api/fetch";
import { chatQueryKeys } from "./queries";

/**
 * Chat search — find the user's chats by title or message content. The api
 * owns the query (owner-scoped, user/assistant text only); web just renders.
 * Debounced + a min length + request cancellation on retype so a type-ahead
 * doesn't hammer the api's single shared Postgres connection (FTS is a
 * follow-up; today it's an unindexed, statement_timeout-bounded scan).
 */
export const MIN_SEARCH_LENGTH = 2;

export type ChatSearchResult = {
  id: string;
  // null = untitled (#78) — a content-only match can surface a chat whose
  // title generation hasn't run yet.
  title: string | null;
  snippet: string | null;
  updatedAt: string;
};

export async function searchChats(
  q: string,
  signal?: AbortSignal,
): Promise<Array<ChatSearchResult>> {
  const { results } = await searchChatsEndpoint(
    { q },
    signal === undefined ? undefined : { signal },
    createAuthenticatedBrowserFetch(globalThis.fetch),
  );

  return results;
}

// Re-exported for callers that need the exact key (e.g. explicit invalidation
// or prefetching) without importing the whole chatQueryKeys factory.
export const chatSearchQueryKey = chatQueryKeys.search;

/**
 * `q` should already be the DEBOUNCED, trimmed term. The query only runs at or
 * above MIN_SEARCH_LENGTH while `enabled`; TanStack passes an AbortSignal that
 * cancels the in-flight request when the term changes (a fresh keystroke).
 */
export function useChatSearchQuery(q: string, enabled: boolean) {
  const trimmed = q.trim();

  return useQuery({
    queryKey: chatSearchQueryKey({ q: trimmed }),
    queryFn: ({ signal }) => searchChats(trimmed, signal),
    enabled: enabled && trimmed.length >= MIN_SEARCH_LENGTH,
    // A live write marks kept results fresh without the matches it does not
    // know of, so enabling the query always reads them again.
    staleTime: 0,
    // The client's default of three retries kept a failure hidden for 7
    // seconds, and 19 when the server timed out each attempt. The palette
    // offers a retry of its own.
    retry: 1,
    // Offline, the default mode holds the request back and reports neither a
    // fetch nor an error, so the palette claimed that nothing matched. Sent
    // anyway, it fails like any other; this mode turns off the refetch on
    // reconnect unless it is asked for.
    networkMode: "always",
    refetchOnReconnect: true,
  });
}
