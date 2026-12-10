import { useQuery, useQueryClient } from "@tanstack/react-query";

import { getQuietHours } from "../../api/generated/quiet-hours/quiet-hours";
import { createAuthenticatedBrowserFetch } from "../../api/fetch";
import type { QuietHoursResponse } from "./types";

export const quietHoursQueryKeys = {
  all: ["quiet-hours"] as const,
  mine: () => [...quietHoursQueryKeys.all, "me"] as const,
};

function authenticatedFetch(): typeof fetch {
  return createAuthenticatedBrowserFetch(globalThis.fetch);
}

export async function fetchQuietHours(): Promise<QuietHoursResponse> {
  return getQuietHours(undefined, authenticatedFetch());
}

/**
 * The caller's own quiet-hours window. Never 404s: an owner with no window
 * gets `{ window: null }`, so there is no first-use branch to handle here.
 */
export function useQuietHoursQuery() {
  const queryClient = useQueryClient();

  return useQuery({
    queryKey: quietHoursQueryKeys.mine(),
    queryFn: fetchQuietHours,
    // Every return re-reads the window, even inside the default staleTime,
    // so a window edited on another device applies at the next return. A
    // pending quiet-hours edit skips that read: it would overwrite the edit's
    // patch, and the last edit's settle re-reads the window anyway.
    refetchOnWindowFocus: () =>
      queryClient.isMutating({ mutationKey: quietHoursQueryKeys.all }) > 0
        ? false
        : "always",
  });
}
