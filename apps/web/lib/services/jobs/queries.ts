import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useState } from "react";

import { useOptionalLiveUpdates } from "@/contexts/live-updates-context";
import { getApiErrorStatus, readApiFailure } from "../../api/errors";
import {
  listChatJobs,
  listChatJobMonitors,
  readChatJobOutput,
  stopChatJob,
  stopChatJobMonitor,
} from "../../api/generated/chats/chats";
import { ChangeChatJobDtoState } from "../../api/generated/models";
import type { ChatJobResponse } from "../../api/generated/models";
import { createAuthenticatedBrowserFetch } from "../../api/fetch";
import { chatQueryKeys } from "../chat/queries";

export const chatJobsQueryKeys = {
  all: ["chat-jobs"] as const,
  chat: (chatId: string) => [...chatJobsQueryKeys.all, chatId] as const,
  // Outside `chat`, so a job-list refresh never refetches settled output.
  output: (chatId: string, jobId: string) =>
    ["chat-job-output", chatId, jobId] as const,
};

const JOBS_POLL_MS = 4000;

export function chatJobsQueryOptions(chatId: string, liveConnected: boolean) {
  return queryOptions({
    queryKey: chatJobsQueryKeys.chat(chatId),
    queryFn: ({ signal }) =>
      listChatJobs(
        chatId,
        { signal },
        createAuthenticatedBrowserFetch(globalThis.fetch),
      ),
    // `chat.upserted` refreshes this cache while connected. Poll only when
    // the live connection is absent; the hook is enabled only while open.
    refetchInterval: liveConnected ? false : JOBS_POLL_MS,
  });
}

export function isLiveChatJob(job: ChatJobResponse): boolean {
  return job.state === "running";
}

export function useChatJobs(chatId: string, enabled: boolean) {
  const liveConnected = useOptionalLiveUpdates()?.connected ?? false;

  return useQuery({
    ...chatJobsQueryOptions(chatId, liveConnected),
    enabled,
    refetchIntervalInBackground: true,
  });
}

const monitorQueryKey = (chatId: string) =>
  ["chat-job-monitors", chatId] as const;

export function useChatJobMonitors(chatId: string, enabled: boolean) {
  return useQuery({
    queryKey: monitorQueryKey(chatId),
    queryFn: ({ queryKey: [, id], signal }) =>
      listChatJobMonitors(
        id,
        { signal },
        createAuthenticatedBrowserFetch(globalThis.fetch),
      ),
    enabled,
    refetchInterval: JOBS_POLL_MS,
  });
}

export function useStopChatJobMonitor() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ chatId, id }: { chatId: string; id: string }) =>
      stopChatJobMonitor(
        chatId,
        id,
        undefined,
        createAuthenticatedBrowserFetch(globalThis.fetch),
      ),
    onSettled: async (_data, _error, { chatId }) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: monitorQueryKey(chatId) }),
        queryClient.invalidateQueries({
          queryKey: chatQueryKeys.deliveries(chatId),
        }),
      ]);
    },
  });
}

/**
 * A settled job's stored output. It never changes once the job settles, so
 * it is read once, when the owner first opens the job, and kept.
 */
export function useChatJobOutput(
  chatId: string,
  jobId: string,
  enabled: boolean,
) {
  return useQuery({
    queryKey: chatJobsQueryKeys.output(chatId, jobId),
    queryFn: ({ queryKey: [, keyChatId, keyJobId], signal }) =>
      readChatJobOutput(
        keyChatId,
        keyJobId,
        { signal },
        createAuthenticatedBrowserFetch(globalThis.fetch),
      ),
    enabled,
    staleTime: Number.POSITIVE_INFINITY,
  });
}

/** The API's own sentence for a failed stop, else the transport's. */
function stopFailureMessage(error: unknown): string {
  const { message } = readApiFailure(error);

  if (message !== undefined) return message;

  return error instanceof Error ? error.message : String(error);
}

/**
 * Stops each job on its own and names the jobs whose stop failed, by id, with
 * the reason. A 409 means the job settled before the stop arrived, so it is
 * no failure; the caller's refetch moves that job to Finished.
 */
async function stopJobs({
  chatId,
  jobIds,
}: {
  chatId: string;
  jobIds: Array<string>;
}): Promise<Record<string, string>> {
  const fetchFn = createAuthenticatedBrowserFetch(globalThis.fetch);
  const request = { state: ChangeChatJobDtoState.cancelled };

  const failures = await Promise.all(
    jobIds.map((jobId) =>
      stopChatJob(chatId, jobId, request, undefined, fetchFn).then(
        () => [],
        (error: unknown) =>
          getApiErrorStatus(error) === 409
            ? []
            : [[jobId, stopFailureMessage(error)] as const],
      ),
    ),
  );

  return Object.fromEntries(failures.flat());
}

/**
 * Stops jobs. `failures` holds, by job id, why the latest stop of each job
 * failed: an attempt replaces the entries of the jobs it covers and keeps the
 * rest, so a later stop of another job does not erase an earlier failure.
 */
export function useStopChatJobs() {
  const queryClient = useQueryClient();

  const [failures, setFailures] = useState<Readonly<Record<string, string>>>(
    {},
  );

  const mutation = useMutation({
    mutationFn: stopJobs,
    onSuccess: (attempt, { jobIds }) =>
      setFailures((previous) => ({
        ...Object.fromEntries(
          Object.entries(previous).filter(([id]) => !jobIds.includes(id)),
        ),
        ...attempt,
      })),
    onSettled: (_failures, _error, { chatId }) =>
      queryClient.invalidateQueries({
        queryKey: chatJobsQueryKeys.chat(chatId),
      }),
  });

  return { ...mutation, failures };
}
