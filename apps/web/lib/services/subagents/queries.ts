import { queryOptions, useQuery } from "@tanstack/react-query";

import { useOptionalLiveUpdates } from "@/contexts/live-updates-context";
import { listSubagents } from "../../api/generated/chats/chats";
import type { SubagentResponse } from "../../api/generated/models";
import { createAuthenticatedBrowserFetch } from "../../api/fetch";
import { isTerminalRunStatus } from "../chat/run-notifications";

export const subagentsQueryKeys = {
  all: ["subagents"] as const,
  chat: (chatId: string) => [...subagentsQueryKeys.all, chatId] as const,
};

const SUBAGENTS_POLL_MS = 4000;

export function subagentsQueryOptions(chatId: string, liveConnected: boolean) {
  return queryOptions({
    queryKey: subagentsQueryKeys.chat(chatId),
    queryFn: ({ signal }) =>
      listSubagents(
        chatId,
        { signal },
        createAuthenticatedBrowserFetch(globalThis.fetch),
      ),
    // Live messages refresh this cache while connected.
    refetchInterval: liveConnected ? false : SUBAGENTS_POLL_MS,
  });
}

/** The subagents of a Chat, read while its session details are open. */
export function useSubagents(chatId: string, enabled: boolean) {
  const liveConnected = useOptionalLiveUpdates()?.connected ?? false;

  return useQuery({
    ...subagentsQueryOptions(chatId, liveConnected),
    enabled,
  });
}

export type SubagentState =
  | "running"
  | "waiting"
  | "completed"
  | "stopped"
  | "failed";

/** What the latest Run of a subagent says of it, in the owner's words. */
export function subagentState({
  runStatus,
}: Pick<SubagentResponse, "runStatus">): SubagentState {
  if (runStatus === "awaiting_jobs" || runStatus === "awaiting_quota")
    return "waiting";

  if (!isTerminalRunStatus(runStatus)) return "running";

  if (runStatus === "completed") return "completed";

  return runStatus === "cancelled" ? "stopped" : "failed";
}
