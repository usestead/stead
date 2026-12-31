import { useQuery } from "@tanstack/react-query";

import { createAuthenticatedBrowserFetch } from "../../api/fetch";
import { listChatCommands } from "../../api/generated/chats/chats";

export const chatCommandsQueryKey = ["chat-commands"] as const;

/** The commands that a send to an existing Chat can run. The API alone parses
 *  them, so a name that is not in this list still reaches it. */
export function useChatCommandsQuery(enabled: boolean) {
  return useQuery({
    queryKey: chatCommandsQueryKey,
    queryFn: ({ signal }) =>
      listChatCommands(
        { signal },
        createAuthenticatedBrowserFetch(globalThis.fetch),
      ),
    enabled,
    staleTime: 60_000,
  });
}
