// Rows per page of a full walk, below the api's cap of 200. `beforeSeq` is
// EXCLUSIVE server-side (maxSeq = beforeSeq - 1), so passing the oldest seq we've
// seen fetches strictly-older rows: no duplicate, no skip at the page boundary.
export const CHAT_HISTORY_PAGE_SIZE = 100;

// The Chat page's own window, smaller than the walk's page above: the page keeps
// every loaded row in memory. The api also ends a page once it holds 256 KiB, so
// a Chat of long replies returns fewer rows; older rows load on scroll.
export const CHAT_WINDOW_SIZE = 40;

/**
 * Load a chat's whole history by following the `beforeSeq` cursor while
 * `hasOlder` says so. `fetchPage` is injected (browser fetch or a test fake), so
 * this loop is pure. Each page is oldest-first; older pages are prepended,
 * yielding a globally oldest→newest array. Used by the full-history readers
 * (chat export and the public share page); the owner chat page reads windowed
 * history through useChatMessagesQuery instead (#187).
 *
 * Generic over any message shape carrying a `seq` cursor, because the public
 * share page reads `SharedChatMessage`, which has fewer fields but the same
 * `beforeSeq` contract.
 *
 * The walk has no page cap: an export or a share that stops early would lose
 * messages without a notice, and each request is already bounded.
 */
export async function paginateAllMessages<T extends { seq: number }>(
  fetchPage: (
    beforeSeq: number | undefined,
  ) => Promise<{ messages: Array<T>; hasOlder: boolean }>,
): Promise<Array<T>> {
  const all: Array<T> = [];
  let beforeSeq: number | undefined;
  let hasOlder = true;

  while (hasOlder) {
    const page = await fetchPage(beforeSeq);
    const nextCursor = page.messages[0]?.seq; // oldest seq of this page

    if (nextCursor === undefined) break;

    // A server that ignores `beforeSeq` returns the same page forever. Reject it
    // before the merge, or its rows are counted twice.
    if (beforeSeq !== undefined && nextCursor >= beforeSeq) break;

    all.unshift(...page.messages);
    beforeSeq = nextCursor;
    ({ hasOlder } = page);
  }

  return all;
}
