import type { InfiniteData, QueryClient } from "@tanstack/react-query";
import type { UIMessage } from "ai";

import { markChatSeen as markChatSeenEndpoint } from "../../api/generated/chats/chats";
import type {
  ChatLatestRunResponse,
  ChatListItemResponse,
} from "../../api/generated/models";
import { createAuthenticatedBrowserFetch } from "../../api/fetch";
import { runIdFromMessageMetadata } from "./history";
import {
  chatListFiltersFromKey,
  chatQueryKeys,
  type ChatResponse,
} from "./queries";

/**
 * The unseen outcome of a Chat, client side (unseen-chat-outcomes design D6):
 * which Run a page may report as seen, and the report itself. The server owns
 * the stored fact and every device reads it from the Chat record.
 */

export type ChatView = {
  /** The Chat record's field; `undefined` when no loaded record has it. */
  unseenRun: ChatListItemResponse["unseenRun"] | undefined;
  latestRun: Pick<ChatLatestRunResponse, "id" | "kind" | "status"> | null;
  messages: ReadonlyArray<Pick<UIMessage, "id" | "role" | "metadata">>;
  /** False on a page opened at a message address, which loads an older window. */
  showsNewest: boolean;
};

/** The ends that leave an outcome; the owner caused a `cancelled` one. */
const OUTCOME_STATUSES: ReadonlySet<ChatLatestRunResponse["status"]> = new Set([
  "completed",
  "failed",
  "expired",
]);

/**
 * The Run whose end this view shows and the owner has not seen, or null. The
 * newest window shows how the latest turn ended when the history's latest Run
 * is that turn, or a compaction that followed it. A window at a message address
 * shows it only when it holds a reply of the Run.
 */
export function shownUnseenRunId(view: ChatView): string | null {
  const { unseenRun, latestRun, messages, showsNewest } = view;

  if (unseenRun === null) return null;

  const endedTurn =
    latestRun?.kind === "turn" && OUTCOME_STATUSES.has(latestRun.status)
      ? latestRun.id
      : null;

  const runId = unseenRun?.id ?? endedTurn;

  if (runId === null) return null;

  if (showsNewest && (endedTurn === runId || latestRun?.kind === "compaction"))
    return runId;

  const showsReply = messages.some(
    (message) =>
      message.role === "assistant" &&
      (runIdFromMessageMetadata(message.metadata) ?? message.id) === runId,
  );

  return showsReply ? runId : null;
}

function withoutUnseenRun(chat: ChatResponse, runId: string): ChatResponse {
  return chat.unseenRun?.id === runId ? { ...chat, unseenRun: null } : chat;
}

function clearUnseenRun(
  queryClient: QueryClient,
  chatId: string,
  runId: string,
): void {
  queryClient.setQueryData<ChatResponse>(
    chatQueryKeys.detail(chatId),
    (chat) => chat && withoutUnseenRun(chat, runId),
  );

  for (const [queryKey, data] of queryClient.getQueriesData<
    InfiniteData<Array<ChatResponse>>
  >({ queryKey: chatQueryKeys.lists() })) {
    if (!chatListFiltersFromKey(queryKey) || !data) continue;

    const holds = data.pages.some((page) =>
      page.some((chat) => chat.id === chatId && chat.unseenRun?.id === runId),
    );

    // Untouched lists keep their identity, so nothing that reads them renders.
    if (!holds) continue;
    queryClient.setQueryData(queryKey, {
      ...data,
      pages: data.pages.map((page) =>
        page.map((chat) =>
          chat.id === chatId ? withoutUnseenRun(chat, runId) : chat,
        ),
      ),
    });
  }
}

/**
 * Report that the owner saw how `runId` ended. The mark clears at once; a
 * failed report reads the lists again, which restores it.
 */
export async function acknowledgeRun(
  queryClient: QueryClient,
  chatId: string,
  runId: string,
): Promise<void> {
  clearUnseenRun(queryClient, chatId, runId);

  try {
    await markChatSeenEndpoint(
      chatId,
      { runId },
      undefined,
      createAuthenticatedBrowserFetch(globalThis.fetch),
    );
    // A list read that began before the report can have put the mark back, or
    // can still do so when it answers, so one in flight starts again.
    clearUnseenRun(queryClient, chatId, runId);
    void queryClient.invalidateQueries({
      queryKey: chatQueryKeys.lists(),
      predicate: (query) => query.state.fetchStatus === "fetching",
    });
  } catch {
    void queryClient.invalidateQueries({ queryKey: chatQueryKeys.lists() });
    void queryClient.invalidateQueries({
      queryKey: chatQueryKeys.detail(chatId),
      exact: true,
    });
  }
}
