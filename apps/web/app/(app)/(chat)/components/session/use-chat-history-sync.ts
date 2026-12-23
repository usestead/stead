/**
 * Resume-on-refresh and live first-send recovery (#49), re-attaching after an
 * interrupted stream (#1284), and adopting the refetched history it triggers
 * (#261). Split out of `use-chat-engine.ts` when its own effects and the send
 * plumbing together outgrew that module's line budget.
 */

import { useCallback, useEffect, useRef } from "react";

import type { ChatStatus, UIMessage } from "ai";

import type { AgUiChatState } from "@/lib/services/chat/ag-ui/use-ag-ui-chat";

import type { ChatLatestRunResponse } from "@/lib/api/generated/models";
import {
  adoptServerHistory,
  replacementContext,
} from "@/lib/services/chat/history-adoption";
import {
  useStreamRepair,
  type StreamInterruption,
} from "@/lib/services/chat/stream-repair";

import {
  isTerminalRunStatus,
  streamingRunId,
} from "@/lib/services/chat/run-notifications";

type UseChatHistorySyncArgs = {
  chatExists: boolean;
  resume: boolean;
  resumeStream: AgUiChatState["resumeStream"];
  refreshChatMessages: () => void;
  chatMessages: Array<UIMessage>;
  messages: Array<UIMessage>;
  status: ChatStatus;
  setMessages: AgUiChatState["setMessages"];
  /** The Chat's newest Run, which tells an in-place reply replacement (a
   *  follow-up) from a plain append. */
  latestRun: ChatLatestRunResponse | null;
  /** The Run whose stream ended while it was still executing (see
   *  `isInterruptedStream`), or null. */
  interruption: StreamInterruption | null;
  /** The ids the next segment's attach waits for: it starts once any one is in
   *  the live log (see `useRunHandoff`). */
  awaitedMessageIds: ReadonlyArray<string>;
  /** Called as the hand-off attach starts. */
  onHandoffAttached: () => void;
};

/** Resume-on-refresh and live first-send recovery (#49), re-attaching after an
 *  interrupted stream (#1284), and adopting the refetched history it triggers
 *  (#261). */
export function useChatHistorySync(args: UseChatHistorySyncArgs) {
  const { resume, resumeStream, refreshChatMessages, messages, status } = args;
  const { latestRun } = args;
  // One attach per mount for the `resume` probe; the repair below claims the
  // same slot so the two cannot start two reconnects on the same chat
  // (#259/#260).
  const attachedRef = useRef(false);

  // Re-read history once the attach settles, INCLUDING when it answers 204.
  // `AgUiChat.resumeStream` reports no finish for a Chat with no executing
  // Run, and with a 60s staleTime nothing else would refetch, so a Run that
  // went terminal between this page's history read and the attach would stay
  // out of the log although its answer is durable (#261). `historyIsFinal`
  // rules that case out, and then a 204 needs no second read.
  const attach = useCallback(
    (historyIsFinal = false) => {
      void resumeStream().then((noExecutingRun) => {
        if (!(noExecutingRun && historyIsFinal)) refreshChatMessages();
      }, refreshChatMessages);
    },
    [resumeStream, refreshChatMessages],
  );

  // One attach per mount: Strict Mode invokes this mount effect twice, and
  // two reconnects on one chat would race on its log (#259/#260). Each route
  // identity has one owner and one chat instance.
  useEffect(() => {
    if (!resume || attachedRef.current) return;
    attachedRef.current = true;
    // Only this probe follows the history read directly. Every other attach
    // comes after a send or a drop, when `latestRun` can be an earlier Run.
    attach(latestRun === null || isTerminalRunStatus(latestRun.status));
  }, [resume, attach, latestRun]);

  // The repair episode itself — immediate first attempt, equal-jitter retries,
  // capped — lives in its own module. This hook owns only the attach and the
  // slot the probe below shares with it (#1284).
  const claimAttachSlot = useCallback(() => {
    attachedRef.current = true;
  }, []);

  useStreamRepair({
    attach,
    interruption: args.interruption,
    currentRunId: streamingRunId(messages),
    healthy: status === "streaming",
    onAttempt: claimAttachSlot,
  });

  useForegroundRefresh(args, attach);
  useHistoryAdoption(args);
  useHandoffAttach({ ...args, attach });
}

/** Refresh durable history on wake. An interrupted, settled stream can use the
 * same attach path as refresh; a live send must keep ownership of its log. */
function useForegroundRefresh(
  { chatExists, status, refreshChatMessages }: UseChatHistorySyncArgs,
  attach: () => void,
) {
  useEffect(() => {
    if (!chatExists) return;

    function refresh() {
      if (document.visibilityState !== "visible" || !navigator.onLine) return;

      if (status === "error") attach();
      else refreshChatMessages();
    }

    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("online", refresh);

    return () => {
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("online", refresh);
    };
  }, [attach, chatExists, refreshChatMessages, status]);
}

/** The next segment of a Run that delivered a message: attach once history put
 *  the delivered message in the log and the segment's stream has ended. The
 *  attach is not the mount probe's, so it does not take that slot. */
function useHandoffAttach({
  awaitedMessageIds,
  status,
  messages,
  attach,
  onHandoffAttached,
}: UseChatHistorySyncArgs & { attach: () => void }) {
  useEffect(() => {
    if (awaitedMessageIds.length === 0 || status !== "ready") return;

    if (!messages.some((message) => awaitedMessageIds.includes(message.id))) {
      return;
    }

    onHandoffAttached();
    attach();
  }, [awaitedMessageIds, status, messages, attach, onHandoffAttached]);
}

/**
 * Adopt that refetched history — the client half of #261. The engine freezes
 * `messages` at creation (see PersistedChatSession) and never re-adopts a
 * later fetch, and the post-finish `router.replace` does NOT remount this
 * component (key={chatId} is unchanged), so a healed history otherwise never
 * reaches the log: the durable answer sits in the query cache, unread. A
 * resume can leave the log stale in two ways — 204 with no stream at all, or
 * a reconnect that arrives after the run's deltas were already emitted and
 * so replays nothing visible. Both end with the server holding the truth.
 * This is also how an on-demand older page (#187) reaches the transcript:
 * the query grows, adoptServerHistory sees newer coverage or a longer
 * window, and the merged list lands via the same setMessages. Guarded on
 * settled state inside adoptServerHistory: mid-turn the live copy
 * legitimately runs AHEAD of the server (an optimistic user turn, an answer
 * still streaming), and overwriting it there is how duplicated/rewound
 * transcripts happen (#259).
 */
function useHistoryAdoption({
  chatMessages,
  messages,
  status,
  setMessages,
  latestRun,
}: UseChatHistorySyncArgs) {
  useEffect(() => {
    const healed = adoptServerHistory({
      status,
      serverMessages: chatMessages,
      liveMessages: messages,
      replacement: replacementContext({ status, latestRun }),
    });

    if (healed !== null) setMessages(healed);
  }, [chatMessages, messages, status, latestRun, setMessages]);
}
