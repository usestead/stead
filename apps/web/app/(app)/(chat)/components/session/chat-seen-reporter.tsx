"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";

import { useQueryClient } from "@tanstack/react-query";

import { parseMessageTargetHash } from "@/lib/services/chat/message-target";
import { useOpenChat } from "@/lib/services/chat/queries";
import {
  acknowledgeRun,
  shownUnseenRunId,
  type ChatView,
} from "@/lib/services/chat/seen";

function subscribeToAttention(onChange: () => void): () => void {
  document.addEventListener("visibilitychange", onChange);
  window.addEventListener("focus", onChange);
  window.addEventListener("blur", onChange);

  return () => {
    document.removeEventListener("visibilitychange", onChange);
    window.removeEventListener("focus", onChange);
    window.removeEventListener("blur", onChange);
  };
}

/** Whether someone can be looking at this page: it is visible and focused. */
function hasAttention(): boolean {
  return document.visibilityState === "visible" && document.hasFocus();
}

/**
 * Whether the address names a message while this newest view is on screen. A
 * link to `#msg-N` mounts the newest view first and remounts on the message's
 * window, so that first pass shows the owner nothing.
 */
function addressNamesMessage(): boolean {
  return parseMessageTargetHash(window.location.hash) !== null;
}

/**
 * Reports the outcome this Chat page shows as seen (unseen-chat-outcomes D6).
 * Renders nothing: it is a component so that a change of the Chat lists it
 * reads renders only itself, not the session.
 */
export function ChatSeenReporter({
  chatId,
  mountedAfterTargetSend,
  ...view
}: {
  chatId: string;
  /** This newest view replaced a message address after a send, and the address
   *  still names the message. */
  mountedAfterTargetSend: boolean;
} & Omit<ChatView, "unseenRun">) {
  const queryClient = useQueryClient();
  const chat = useOpenChat(chatId, { fetch: false });

  const attention = useSyncExternalStore(
    subscribeToAttention,
    hasAttention,
    () => false,
  );

  const runId = shownUnseenRunId({ ...view, unseenRun: chat?.unseenRun });

  const mayStandIn = view.showsNewest && !mountedAfterTargetSend;

  // One report per Run while attention lasts: a failed report restores the
  // mark, and without this the restored mark would report again at once.
  const reported = useRef<string | null>(null);

  useEffect(() => {
    if (!attention) {
      reported.current = null;

      return;
    }

    if (runId === null || reported.current === runId) return;

    if (mayStandIn && addressNamesMessage()) return;
    reported.current = runId;
    void acknowledgeRun(queryClient, chatId, runId);
  }, [attention, chatId, mayStandIn, queryClient, runId]);

  return null;
}
