import { useCallback, useMemo, useState } from "react";

import { useMe } from "@/lib/services/auth/queries";
import { useConversationPromptDraft } from "../composer/use-prompt-draft";

import type { ChatStatus, FileUIPart, UIMessage } from "ai";

import type { AgUiChatState } from "@/lib/services/chat/ag-ui/use-ag-ui-chat";
import { useQueryClient } from "@tanstack/react-query";

import { useActiveRuns } from "@/contexts/active-runs-context";
import { compactionBoundaryIndex } from "@/lib/services/chat/compaction";
import type { ChatLatestRunResponse } from "@/lib/api/generated/models";
import { modelDisplayName } from "@/lib/services/models/queries";
import type { FollowUpRunRequest } from "@/lib/services/chat/transport";
import { useStreamInterruption } from "@/lib/services/chat/stream-repair";
import {
  mergeTrustedModelContextParts,
  type Compaction,
} from "@/lib/services/chat/history";
import {
  useChatEngine,
  useChatPresenceEffects,
  useChatRefresh,
  useChatSendTransport,
} from "./use-chat-engine";
import { useComposerSelection } from "../composer/use-composer-selection";
import { useChatHistorySync } from "./use-chat-history-sync";
import { hiddenFollowUpReplyIndex } from "../transcript/turn-action-rules";
import {
  replacementContext,
  supersededReplyIndexes,
} from "@/lib/services/chat/history-adoption";
import { usePendingStop } from "./use-pending-stop";
import { isCommandText, sendableText } from "@/lib/services/chat/deliveries";
import { useChatDelivery } from "./use-chat-delivery";
import { useRunHandoff } from "./use-run-handoff";
import {
  namedNextCandidate,
  waitingNextCandidate,
  type NamedNextCandidate,
} from "@/lib/services/models/next-candidate";
import {
  useNextCandidateSwitch,
  type RunNextCandidateSwitch,
} from "./use-next-candidate";
import {
  attachmentFileParts,
  type ComposerAttachments,
  revokePreviews,
  useComposerAttachments,
} from "../composer/use-composer-attachments";

type ChatSubmitHandlersArgs = {
  sendMessage: AgUiChatState["sendMessage"];
  status: ChatStatus;
  modelReadyForSend: boolean;
  onSendStarted: () => void;
  onSendFailed: () => void;
  input: string;
  draftStorage: ReturnType<typeof useConversationPromptDraft>[2];
  setSendError: (error: Error | null) => void;
  attachments: ComposerAttachments;
};

/** The user message for `sendMessage`: file parts in thumbnail order, and no
 *  text part for an image-only message (the API rejects blank text). */
function outgoingMessage(text: string, files: Array<FileUIPart>) {
  return text ? { text, files } : { files };
}

/** Clears the composer, sends, and restores the text and images if the send
 *  throws; images attached while it was pending stay after the restored ones. */
async function sendComposed(
  {
    draftStorage,
    input,
    setSendError,
    sendMessage,
    onSendStarted,
    onSendFailed,
    attachments,
  }: ChatSubmitHandlersArgs,
  text: string,
  files: Array<FileUIPart>,
) {
  const sent = attachments.items;
  const submitted = draftStorage.capture(input);
  submitted.hide();
  attachments.clear();
  setSendError(null);

  try {
    // Mark the canonical URL synchronously before the first request. A hard
    // reload can then recover this exact identity without sessionStorage.
    onSendStarted();
    // First message to a new chat upserts it server-side, then streams (#86). The id is
    // adopted as active in onFinish, once the chat is known to exist.
    await sendMessage(outgoingMessage(text, files), {
      onAccepted: submitted.retire,
    });
    revokePreviews(sent);
  } catch (error) {
    onSendFailed();
    const saved = submitted.restore();
    const message = error instanceof Error ? error.message : String(error);
    attachments.restore(sent);
    setSendError(
      new Error(
        saved
          ? message
          : `${message} The restored draft could not be saved in this browser. Copy it before reloading.`,
      ),
    );
  }
}

/** The composer's submit handler — split out of `useChatActions` as a
 *  plain factory, it calls no hooks. */
function createHandleSubmit(args: ChatSubmitHandlersArgs) {
  const { input, status, modelReadyForSend, attachments } = args;

  return async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = sendableText(input);
    const files = attachmentFileParts(attachments.items);

    if (
      (!text && files.length === 0) ||
      status === "streaming" ||
      status === "submitted" ||
      !modelReadyForSend ||
      attachments.sendBlocked
    ) {
      return;
    }

    await sendComposed(args, text, files);
  };
}

type UseChatActionsArgs = {
  draft: ReturnType<typeof draftIdentity>;
  messages: Array<UIMessage>;
  stop: AgUiChatState["stop"];
  sendMessage: AgUiChatState["sendMessage"];
  status: ChatStatus;
  modelReadyForSend: boolean;
  onSendStarted: () => void;
  onSendFailed: () => void;
};

/** The composer's own input/error state plus its two submit-adjacent
 *  handlers — split out so `useChatConversation` composes only the pieces
 *  of state it owns directly. */
function useChatActions({
  draft,
  messages,
  stop,
  onSendFailed,
  ...submit
}: UseChatActionsArgs) {
  const [input, setInput, draftStorage] = useConversationPromptDraft(draft);

  const [sendError, setSendError] = useState<Error | null>(null);
  const attachments = useComposerAttachments();

  const { pendingStop, requestStop, clearPendingStop } = usePendingStop({
    messages,
    stop,
    status: submit.status,
  });

  const handleSubmit = createHandleSubmit({
    ...submit,
    input,
    draftStorage,
    setSendError,
    attachments,
    onSendFailed: () => {
      clearPendingStop();
      onSendFailed();
    },
  });

  return {
    input,
    setInput,
    draftStorage,
    sendError,
    handleStop: requestStop,
    handleSubmit,
    pendingStop,
    attachments,
  };
}

/** Every piece of state `useChatConversation` needs that isn't specific to
 *  one `chatId`'s live chat engine: chat-context/active-runs reads,
 *  model-selection readiness, the send transport, and the cache-refresh
 *  callbacks. Composed here so `useChatConversation` stays a thin owner. */
function useChatSetup(chatId: string) {
  const queryClient = useQueryClient();
  const { trackRun, untrackChat, markChatSeen } = useActiveRuns();
  const selection = useComposerSelection();
  const ownerId = useMe().data?.id;
  const transport = useChatSendTransport(chatId, selection, ownerId);
  const refresh = useChatRefresh(chatId, queryClient);

  return {
    ...selection,
    transport,
    ownerId,
    ...refresh,
    trackRun,
    untrackChat,
    markChatSeen,
  };
}

/** Run history and presence share the same engine snapshot. */
function useChatSideEffects(
  args: Parameters<typeof useChatHistorySync>[0] &
    Parameters<typeof useChatPresenceEffects>[0],
) {
  useChatHistorySync(args);
  useChatPresenceEffects(args);
}

// Surface conversation compaction as the checkpoint boundary (#57): the
// checkpoint arrives as an owner history row, while `toChatUiMessages`
// deliberately drops that non-conversation row before rendering. The
// checkpoint's absorbed-through boundary still places the marker before the
// triggering user row.
type ChatTranscriptInput = {
  messages: Array<UIMessage>;
  chatMessages: Array<UIMessage>;
  compaction: Compaction | null;
  status: ChatStatus;
  latestRun: ChatLatestRunResponse | null;
};

function deriveChatTranscript(input: ChatTranscriptInput) {
  const { compaction, latestRun, status } = input;

  // A compaction Run streams no reply; drop any assistant row under its id.
  const compactionRunId =
    latestRun?.kind === "compaction" ? latestRun.id : null;

  const merged = mergeTrustedModelContextParts(
    input.messages,
    input.chatMessages,
  ).filter(
    (message) =>
      message.role !== "system" &&
      !(message.role === "assistant" && message.id === compactionRunId),
  );

  // A follow-up Run of the latest turn that has not settled replaced its
  // reply: hide that reply so a reload before the dispatch shows the resumed
  // stream alone (turn-actions D13). The same holds for any durable reply a
  // live stream already supersedes, because the stream attaches after it and a
  // history read that raced the follow-up can put the old copy back.
  const hidden = supersededReplyIndexes(
    merged,
    replacementContext({ status, latestRun }),
  );

  const followUpReply = hiddenFollowUpReplyIndex(merged, latestRun);

  if (followUpReply !== null) hidden.add(followUpReply);

  const displayMessages =
    hidden.size === 0
      ? merged
      : merged.filter((_message, index) => !hidden.has(index));

  // SAFETY: `UIMessage["metadata"]` is generic/unknown-shaped at the type
  // level; every message here is one this app persisted, so its metadata is
  // always this app's own `{ seq?: number }` shape (or absent).
  const compactionIndex = compactionBoundaryIndex(
    displayMessages as ReadonlyArray<{ metadata?: { seq?: number } }>,
    compaction?.absorbedThroughSeq ?? null,
  );

  return { displayMessages, compactionIndex };
}

function useChatTranscript({
  messages,
  chatMessages,
  compaction,
  status,
  latestRun,
}: ChatTranscriptInput) {
  return useMemo(
    () =>
      deriveChatTranscript({
        messages,
        chatMessages,
        compaction,
        status,
        latestRun,
      }),
    [messages, chatMessages, compaction, status, latestRun],
  );
}

type UseChatEngineStateArgs = {
  initialChatExists: boolean;
  chatId: string;
  chatMessages: Array<UIMessage>;
  compaction: Compaction | null;
  latestRun: ChatLatestRunResponse | null;
  resume: boolean;
  onFinished: () => boolean;
  onTargetSendInterrupted: () => boolean;
  onSendFailed: () => void;
  setup: ReturnType<typeof useChatSetup>;
};

/** The chat engine itself, plus everything derived from its live
 *  messages: the displayed transcript, the compaction boundary, and every
 *  effect that reacts to them. Split out so `useChatConversation` composes
 *  only a handful of top-level calls. */
function useChatEngineState(args: UseChatEngineStateArgs) {
  const { chatId, chatMessages, compaction, latestRun, resume, setup } = args;
  // The run whose stream dropped while it was still executing (#1284). Held
  // here rather than acted on in the finish handler: re-attaching needs the
  // `Chat` instance `useChatEngine` returns, and an effect is where that
  // boundary is already crossed.
  const streamInterruption = useStreamInterruption();
  const handoff = useRunHandoff(setup.refreshChatMessages);

  const engine = useChatEngine({
    ...setup,
    chatId,
    chatMessages,
    onFinished: args.onFinished,
    onTargetSendInterrupted: args.onTargetSendInterrupted,
    onSendFailed: args.onSendFailed,
    onStreamInterrupted: streamInterruption.report,
    onSegmentDelivered: handoff.begin,
  });

  const transcript = useChatTranscript({
    messages: engine.messages,
    chatMessages,
    compaction,
    status: engine.status,
    latestRun,
  });

  const chatExists =
    args.initialChatExists || transcript.displayMessages.length > 0;

  useChatSideEffects({
    ...setup,
    resume,
    chatExists,
    resumeStream: engine.resumeStream,
    chatMessages,
    messages: engine.messages,
    status: engine.status,
    setMessages: engine.setMessages,
    chatId,
    latestRun,
    interruption: streamInterruption.interruption,
    awaitedMessageIds: handoff.awaited,
    onHandoffAttached: handoff.settle,
  });

  return { engine, handoff, ...transcript };
}

/** The quota wait's next candidate, named for the action, or null when no role
 *  Run waits (model-roles "A role Run in a quota wait offers the next
 *  candidate"). */
function quotaNextCandidate(
  setup: ReturnType<typeof useChatSetup>,
  latestRun: ChatLatestRunResponse | null,
): NamedNextCandidate | null {
  const candidate = waitingNextCandidate(latestRun, setup.roles);

  return candidate === undefined
    ? null
    : namedNextCandidate(candidate, setup.availableModels);
}

/** The Run state the composer paints: its newest Run and the action that
 *  moves a waiting one onto the next candidate. */
type ComposerRunState = {
  latestRun: ChatLatestRunResponse | null;
  nextCandidate: RunNextCandidateSwitch;
};

/** A new Chat has no transcript to display a refused first send. */
function composerNotice(
  delivery: ReturnType<typeof useChatDelivery>,
  error: Error | null,
) {
  if (!delivery.exists && error)
    return { kind: "error" as const, message: error.message };

  return delivery.notice;
}

function composerQuotaState(
  run: ComposerRunState,
  setup: ReturnType<typeof useChatSetup>,
) {
  const { latestRun, nextCandidate } = run;

  return {
    quotaWait:
      latestRun?.status === "awaiting_quota" ? latestRun.quotaWait : null,
    quotaModelName:
      latestRun === null
        ? ""
        : modelDisplayName(latestRun.modelId, setup.availableModels),
    quotaNextCandidate: quotaNextCandidate(setup, latestRun),
    pendingNextCandidate: nextCandidate.pending,
    onNextCandidate: nextCandidate.request,
  };
}

/** Pure — no hooks: the `ChatComposer` props derived from setup and
 *  actions. Split out purely to shrink `useChatConversation`'s own line
 *  count. */
function buildComposerState(
  setup: ReturnType<typeof useChatSetup>,
  actions: ReturnType<typeof useChatActions>,
  delivery: ReturnType<typeof useChatDelivery>,
  run: ComposerRunState,
) {
  return {
    ...composerQuotaState(run, setup),
    ownerId: setup.ownerId,
    chatStored: delivery.exists,
    input: actions.input,
    setInput: actions.setInput,
    captureDraft: actions.draftStorage.capture,
    // Only an existing Chat can recognize slash commands. On the draft page
    // even slash-prefixed text stays on the normal create-and-stream path.
    handleSubmit: (event: React.FormEvent<HTMLFormElement>) => {
      if (delivery.runActive) {
        event.preventDefault();

        return delivery.deliver("steer");
      }

      if (delivery.exists && isCommandText(actions.input)) {
        event.preventDefault();

        return delivery.deliver();
      }

      return actions.handleSubmit(event);
    },
    handleStop: delivery.handleStop,
    runActive: delivery.runActive,
    onDeliver: delivery.deliver,
    notice: composerNotice(delivery, actions.sendError),
    pendingStop: actions.pendingStop,
    attachments: actions.attachments,
    modelReadyForSend:
      setup.modelReadyForSend && (!delivery.runActive || delivery.exists),
    modelSendUnavailableReason: setup.modelSendUnavailableReason,
  };
}

/** Pure — no hooks: the `ChatTranscript` props derived from setup, actions,
 *  and engine state. Split out purely to shrink `useChatConversation`'s own
 *  line count. */
function buildTranscriptState(
  setup: ReturnType<typeof useChatSetup>,
  actions: ReturnType<typeof useChatActions>,
  engineState: ReturnType<typeof useChatEngineState>,
) {
  return {
    displayMessages: engineState.displayMessages,
    compactionIndex: engineState.compactionIndex,
    availableModels: setup.availableModels,
    roles: setup.roles,
    displayedError: actions.sendError ?? engineState.engine.error,
  };
}

/** The follow-up sender: `regenerate()` with a body naming the action, which
 *  the transport routes to the follow-up Run (turn-actions D13). It marks the
 *  send like the composer does, so a follow-up in a target view still clears
 *  its tracking and refreshes history when it finishes. */
export function useFollowUpRun(
  regenerate: AgUiChatState["regenerate"],
  onSendStarted: () => void,
  refreshChatMessages: () => void,
) {
  return useCallback(
    (request: FollowUpRunRequest) => {
      onSendStarted();
      // The stream paints the new segment, while the reply it replaces (or,
      // for a next candidate, the failed reply and the switch host message)
      // only exists in history: re-read it once the segment settles, so the
      // transcript's hiding rule can key on the fresh `latestRun.messageId`.
      // A stream that fails reports through the engine's own error path.
      void regenerate({ body: request })
        .catch(() => undefined)
        .finally(refreshChatMessages);
    },
    [regenerate, onSendStarted, refreshChatMessages],
  );
}

export type UseChatConversationArgs = {
  persistedChat: boolean;
  chatId: string;
  chatMessages: Array<UIMessage>;
  compaction: Compaction | null;
  latestRun: ChatLatestRunResponse | null;
  initialChatExists: boolean;
  onFinished: () => boolean;
  onTargetSendInterrupted: () => boolean;
  onSendFailed: () => void;
  onSendStarted: () => void;
  resume: boolean;
};

/** Pure — no hooks: the `PendingDeliveries` props from the delivery state. */
function buildPendingState(delivery: ReturnType<typeof useChatDelivery>) {
  return {
    items: delivery.items,
    paused: delivery.paused,
    hurryable: delivery.hurryable,
    onSteerNow: delivery.steerNow,
    onInterruptNow: delivery.interruptNow,
    onDelete: delivery.remove,
    onEdit: delivery.edit,
  };
}

/** The messages that wait for a live Run: the composer's draft, the engine's
 *  stream, and the hand-off to the next segment, joined (run-steering D11). */
function useConversationDelivery(
  args: UseChatConversationArgs,
  setup: ReturnType<typeof useChatSetup>,
  engineState: ReturnType<typeof useChatEngineState>,
  actions: ReturnType<typeof useChatActions>,
) {
  return useChatDelivery({
    chatId: args.chatId,
    exists: draftIdentity(args, engineState.engine.messages, setup.ownerId)
      .accepted,
    status: engineState.engine.status,
    latestRun: args.latestRun,
    messages: engineState.engine.messages,
    input: actions.input,
    setInput: actions.setInput,
    draftStorage: actions.draftStorage,
    ownerId: setup.ownerId,
    attachments: actions.attachments,
    modelReadyForSend: setup.modelReadyForSend,
    stop: actions.handleStop,
    handoff: engineState.handoff,
  });
}

function draftIdentity(
  args: UseChatConversationArgs,
  messages: Array<UIMessage>,
  ownerId: string | undefined,
) {
  return {
    chatId: args.chatId,
    ownerId,
    // RUN_STARTED publishes an assistant message before any reply text arrives.
    accepted:
      args.persistedChat ||
      messages.some((message) => message.role === "assistant"),
  };
}

/**
 * Owns every piece of state `ChatSessionContent` needs: the model
 * selection, the send transport, the chat engine itself, history
 * resume/adoption, run presence, and the composer's submit handlers. Split
 * out so `ChatSessionContent` composes only markup — this hook must stay a
 * direct call from that component's own render (see `useChatEngine`'s
 * comment on why).
 */
export function useChatConversation(args: UseChatConversationArgs) {
  const { chatId, onSendStarted, onSendFailed } = args;
  const [inspectedRunId, setInspectedRunId] = useState<string | null>(null);
  const setup = useChatSetup(chatId);
  const engineState = useChatEngineState({ ...args, setup });

  const actions = useChatActions({
    draft: draftIdentity(args, engineState.engine.messages, setup.ownerId),
    messages: engineState.engine.messages,
    stop: engineState.engine.stop,
    sendMessage: engineState.engine.sendMessage,
    status: engineState.engine.status,
    modelReadyForSend: setup.modelReadyForSend,
    onSendStarted,
    onSendFailed,
  });

  const nextCandidate = useNextCandidateSwitch(
    args.latestRun,
    setup.refreshChatMessages,
  );

  const onFollowUp = useFollowUpRun(
    engineState.engine.regenerate,
    onSendStarted,
    setup.refreshChatMessages,
  );

  const delivery = useConversationDelivery(args, setup, engineState, actions);

  return {
    status: engineState.engine.status,
    composer: buildComposerState(setup, actions, delivery, {
      latestRun: args.latestRun,
      nextCandidate,
    }),
    pending: buildPendingState(delivery),
    transcript: {
      ...buildTranscriptState(setup, actions, engineState),
      latestRun: args.latestRun,
      onFollowUp,
    },
    dialog: { inspectedRunId, setInspectedRunId },
  };
}
