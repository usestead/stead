import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { apiFailureMessage, getApiErrorStatus } from "../../api/errors";
import { createAuthenticatedBrowserFetch } from "../../api/fetch";
import {
  changeSchedule,
  deleteSchedule,
  listChatSchedules,
  listSchedules,
} from "../../api/generated/schedules/schedules";

export const schedulesQueryKeys = {
  all: ["schedules"] as const,
  chat: (chatId: string) =>
    [...schedulesQueryKeys.all, "chat", chatId] as const,
  /** Every schedule of the owner. */
  mine: () => [...schedulesQueryKeys.all, "mine"] as const,
};

/** The schedules of a Chat, read while its session details are open. */
export function useChatSchedules(chatId: string, enabled: boolean) {
  return useQuery({
    queryKey: schedulesQueryKeys.chat(chatId),
    queryFn: ({ queryKey: [, , id], signal }) =>
      listChatSchedules(
        id,
        { signal },
        createAuthenticatedBrowserFetch(globalThis.fetch),
      ),
    enabled,
  });
}

/** Every schedule of the owner, for Settings. */
export function useSchedulesQuery() {
  return useQuery({
    queryKey: schedulesQueryKeys.mine(),
    queryFn: ({ signal }) =>
      listSchedules(
        { signal },
        createAuthenticatedBrowserFetch(globalThis.fetch),
      ),
  });
}

export type ScheduleAction = "pause" | "resume" | "delete";

type ScheduleChange = { id: string; action: ScheduleAction };

async function applyChange({ id, action }: ScheduleChange): Promise<void> {
  const fetchFn = createAuthenticatedBrowserFetch(globalThis.fetch);

  if (action !== "delete") {
    await changeSchedule(
      id,
      { paused: action === "pause" },
      undefined,
      fetchFn,
    );

    return;
  }

  try {
    await deleteSchedule(id, undefined, fetchFn);
  } catch (error) {
    // It is gone already: it fired, or another tab or a Run removed it.
    if (getApiErrorStatus(error) !== 404) throw error;
  }
}

/** The owner's changes to schedules, one at a time, and the last failure. */
export function useScheduleChanges() {
  const queryClient = useQueryClient();

  const mutation = useMutation({
    mutationFn: applyChange,
    // Session details and Settings show the same schedules. A first read in
    // flight can predate the change, and an invalidation alone keeps it.
    onSettled: async () => {
      await queryClient.cancelQueries({ queryKey: schedulesQueryKeys.all });
      await queryClient.invalidateQueries({ queryKey: schedulesQueryKeys.all });
    },
  });

  return {
    change: mutation.mutate,
    pending: mutation.isPending,
    failure: mutation.isError
      ? {
          ...mutation.variables,
          message: apiFailureMessage(mutation.error),
        }
      : undefined,
  };
}
