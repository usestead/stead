"use client";

import { useCallback } from "react";

import { useQueryClient } from "@tanstack/react-query";
import { usePathname, useRouter } from "next/navigation";

import { toast } from "@workspace/ui/components/sonner";

import { chatsQueryOptions } from "@/lib/services/chat/queries";
import { nextUnseenChatId } from "@/lib/services/chat/unseen-chats";

import {
  chatListFilters,
  pinnedChatsFilters,
} from "../(app)/(chat)/components/chat-list-view";

/** One toast at a time, however often the owner presses the keys. */
const TOAST_ID = "next-unseen-chat";

/**
 * Opens the next Chat with an unseen outcome. The visit reports it as seen, so
 * repeated use walks through all of them. A loaded list is current while live
 * updates arrive. A reconnect marks it invalid, and no page may observe it, so
 * it is read again here then, and when no earlier page loaded it.
 */
export function useNextUnseenChat(): () => Promise<void> {
  const queryClient = useQueryClient();
  const router = useRouter();
  const pathname = usePathname();

  return useCallback(async () => {
    const openChatId = /^\/chat\/([^/]+)/.exec(pathname)?.[1];

    try {
      const lists = await Promise.all(
        [pinnedChatsFilters(), chatListFilters("active")].map((filters) =>
          queryClient.fetchInfiniteQuery({
            ...chatsQueryOptions(filters),
            staleTime: Infinity,
          }),
        ),
      );

      const next = nextUnseenChatId(
        lists.flatMap((list) => list.pages.flat()),
        openChatId,
      );

      if (next) router.push(`/chat/${next}`);
      else toast.message("No unseen chats.", { id: TOAST_ID });
    } catch {
      toast.error("Couldn't load your chats.", { id: TOAST_ID });
    }
  }, [pathname, queryClient, router]);
}
