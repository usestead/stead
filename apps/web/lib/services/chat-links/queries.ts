import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { readApiFailure } from "../../api/errors";
import {
  addChatLink,
  listChatLinks,
  removeChatLink,
} from "../../api/generated/chats/chats";
import { createAuthenticatedBrowserFetch } from "../../api/fetch";

export const chatLinksQueryKeys = {
  all: ["chat-links"] as const,
  chat: (chatId: string) => [...chatLinksQueryKeys.all, chatId] as const,
};

/** The links of a Chat, read while its session details are open. */
export function useChatLinks(chatId: string, enabled: boolean) {
  return useQuery({
    queryKey: chatLinksQueryKeys.chat(chatId),
    queryFn: ({ queryKey: [, id], signal }) =>
      listChatLinks(
        id,
        { signal },
        createAuthenticatedBrowserFetch(globalThis.fetch),
      ),
    enabled,
  });
}

/** The API's own sentence for a failed change, else the transport's. */
export function chatLinkFailureMessage(error: unknown): string {
  const { message } = readApiFailure(error);

  if (message !== undefined) return message;

  return error instanceof Error ? error.message : String(error);
}

/** The server answers the new list, so each change refetches it on settle. */
function useInvalidateLinks() {
  const queryClient = useQueryClient();

  return (chatId: string) =>
    queryClient.invalidateQueries({
      queryKey: chatLinksQueryKeys.chat(chatId),
    });
}

export function useAddChatLink() {
  const invalidate = useInvalidateLinks();

  return useMutation({
    mutationFn: ({ chatId, url }: { chatId: string; url: string }) =>
      addChatLink(
        chatId,
        { url },
        undefined,
        createAuthenticatedBrowserFetch(globalThis.fetch),
      ),
    onSettled: (_data, _error, { chatId }) => invalidate(chatId),
  });
}

export function useRemoveChatLink() {
  const invalidate = useInvalidateLinks();

  return useMutation({
    mutationFn: ({ chatId, linkId }: { chatId: string; linkId: string }) =>
      removeChatLink(
        chatId,
        linkId,
        undefined,
        createAuthenticatedBrowserFetch(globalThis.fetch),
      ),
    onSettled: (_data, _error, { chatId }) => invalidate(chatId),
  });
}
