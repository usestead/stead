import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  createTelegramLinkCode,
  deleteTelegramLink,
  getTelegramChannel,
} from "../../api/generated/telegram/telegram";
import { createAuthenticatedBrowserFetch } from "../../api/fetch";

export const telegramQueryKeys = {
  all: ["telegram"] as const,
  mine: () => [...telegramQueryKeys.all, "me"] as const,
};

export const telegramMutationKeys = {
  all: ["telegram", "mutations"] as const,
  createCode: () => [...telegramMutationKeys.all, "create-code"] as const,
  removeLink: () => [...telegramMutationKeys.all, "remove-link"] as const,
};

/** The link is made in Telegram, so only another read can show it. */
const WAIT_POLL_MS = 2000;

const authenticatedFetch = () =>
  createAuthenticatedBrowserFetch(globalThis.fetch);

/** The channel and the owner's link. `waiting` reads it until a link exists. */
export function useTelegramChannel({ waiting }: { waiting: boolean }) {
  return useQuery({
    queryKey: telegramQueryKeys.mine(),
    queryFn: () => getTelegramChannel(undefined, authenticatedFetch()),
    // The owner can link or unlink in Telegram, so a fresh read can be wrong.
    refetchOnWindowFocus: "always",
    refetchInterval: ({ state }) =>
      waiting && !state.data?.link ? WAIT_POLL_MS : false,
  });
}

/** Opens a one-time link, which ends the last one. */
export function useCreateTelegramLinkCode() {
  return useMutation({
    mutationKey: telegramMutationKeys.createCode(),
    mutationFn: () => createTelegramLinkCode(undefined, authenticatedFetch()),
  });
}

export function useRemoveTelegramLink() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: telegramMutationKeys.removeLink(),
    mutationFn: () => deleteTelegramLink(undefined, authenticatedFetch()),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: telegramQueryKeys.mine() }),
  });
}
