import { useMutation, useQueryClient } from "@tanstack/react-query";

import {
  clearQuietHours as clearQuietHoursEndpoint,
  setQuietHours as setQuietHoursEndpoint,
} from "../../api/generated/quiet-hours/quiet-hours";
import { createAuthenticatedBrowserFetch } from "../../api/fetch";
import { toast } from "@workspace/ui/components/sonner";
import { quietHoursQueryKeys } from "./queries";
import type { QuietHoursInput, QuietHoursResponse } from "./types";

export const quietHoursMutationKeys = {
  all: ["quiet-hours", "mutations"] as const,
  set: () => [...quietHoursMutationKeys.all, "set"] as const,
  clear: () => [...quietHoursMutationKeys.all, "clear"] as const,
};

/** One scope for both mutations: a switch-off right after a time change runs
 *  after it, so the last click wins at the server too. */
const QUIET_HOURS_SCOPE = { id: "quiet-hours" } as const;

function authenticatedFetch(): typeof fetch {
  return createAuthenticatedBrowserFetch(globalThis.fetch);
}

export async function setQuietHours(
  input: QuietHoursInput,
): Promise<QuietHoursResponse> {
  return setQuietHoursEndpoint(input, undefined, authenticatedFetch());
}

export async function clearQuietHours(): Promise<void> {
  return clearQuietHoursEndpoint(undefined, authenticatedFetch());
}

/**
 * Optimistic update shared by set and clear, following the repo's mutation
 * discipline (see `services/org-units/mutations.ts`): cancel, snapshot, patch,
 * roll back on error, invalidate on settle. The next state is the request
 * itself, so the switch and selects answer before the round trip.
 *
 * Every queued edit runs `onMutate` before the scope lets its request start,
 * so the cache already shows the latest edit. While a later edit is pending,
 * a rollback or refetch would overwrite it; only the last pending edit rolls
 * back and refetches.
 */
function useQuietHoursUpdate<Input, Saved>(options: {
  mutationKey: ReadonlyArray<string>;
  mutationFn: (input: Input) => Promise<Saved>;
  next: (input: Input) => QuietHoursResponse;
}) {
  const queryClient = useQueryClient();
  const key = quietHoursQueryKeys.mine();

  const isLastPending = () =>
    queryClient.isMutating({ mutationKey: quietHoursMutationKeys.all }) === 1;

  return useMutation({
    mutationKey: options.mutationKey,
    scope: QUIET_HOURS_SCOPE,
    mutationFn: options.mutationFn,
    onMutate: async (input) => {
      await queryClient.cancelQueries({ queryKey: key });

      const previous = queryClient.getQueryData<QuietHoursResponse>(key);

      queryClient.setQueryData<QuietHoursResponse>(key, options.next(input));

      return { previous };
    },
    onSuccess: () => {
      toast.success("Quiet hours updated");
    },
    onError: (_error, _input, context) => {
      if (context?.previous && isLastPending()) {
        queryClient.setQueryData(key, context.previous);
      }

      toast.error("Couldn't update quiet hours");
    },
    onSettled: () => {
      if (isLastPending()) {
        void queryClient.invalidateQueries({ queryKey: key });
      }
    },
  });
}

/** Sets or replaces the window. */
export function useSetQuietHoursMutation() {
  return useQuietHoursUpdate<QuietHoursInput, QuietHoursResponse>({
    mutationKey: quietHoursMutationKeys.set(),
    mutationFn: setQuietHours,
    next: (input) => ({ window: input }),
  });
}

/** Clears the window: quiet hours off. */
export function useClearQuietHoursMutation() {
  return useQuietHoursUpdate<void, void>({
    mutationKey: quietHoursMutationKeys.clear(),
    mutationFn: clearQuietHours,
    next: () => ({ window: null }),
  });
}
