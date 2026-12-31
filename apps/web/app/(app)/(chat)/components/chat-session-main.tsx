"use client";

import { Spinner } from "@workspace/ui/components/spinner";

import type { ChatHistory } from "@/lib/services/chat/history";

import { ChatMarkdownUnavailable } from "./chat-unavailable";
import { ChatSeenReporter } from "./session/chat-seen-reporter";
import type { useChatConversation } from "./session/use-chat-conversation";
import {
  ChatMarkdownGate,
  type useChatMarkdownReady,
} from "./session/use-chat-markdown-ready";
import { ChatTranscript } from "./transcript/chat-transcript";

/** Centered markdown-chunk wait state. Same flex slot as `ChatTranscript`
 *  (`relative flex-1 overflow-hidden`) so swapping to the real transcript
 *  does not move the composer. */
function ChatMarkdownLoading() {
  return (
    <div className="relative flex flex-1 items-center justify-center overflow-hidden">
      <Spinner className="size-6" />
    </div>
  );
}

type ChatSessionMainProps = Pick<
  ChatHistory,
  "compaction" | "droppedMessages"
> & {
  markdown: ReturnType<typeof useChatMarkdownReady>;
  chatId: string;
  mountedAfterTargetSend: boolean;
  hasOlderMessages: boolean;
  isLoadingOlderMessages: boolean;
  onLoadOlderMessages: () => void;
  transcript: ReturnType<typeof useChatConversation>["transcript"];
  status: ReturnType<typeof useChatConversation>["status"];
  onInspectContext: (runId: string) => void;
  targetSeq: number | null;
};

/** The transcript of a session, or what stands in for it while the markdown
 *  renderer loads. */
export function ChatSessionMain(props: ChatSessionMainProps) {
  const { chatId, markdown, targetSeq, transcript } = props;

  if (markdown.failed)
    return <ChatMarkdownUnavailable retry={markdown.retry} />;

  // The transcript is in the server HTML and stays on screen while the
  // renderer chunks download; a page opened by a client navigation shows the
  // spinner until then.
  return (
    <ChatMarkdownGate loading={<ChatMarkdownLoading />}>
      <ChatSeenReporter
        chatId={chatId}
        latestRun={transcript.latestRun}
        messages={transcript.displayMessages}
        mountedAfterTargetSend={props.mountedAfterTargetSend}
        showsNewest={targetSeq === null}
      />
      <ChatTranscript
        chatId={chatId}
        displayMessages={transcript.displayMessages}
        compaction={props.compaction}
        compactionIndex={transcript.compactionIndex}
        hasOlderMessages={props.hasOlderMessages}
        isLoadingOlderMessages={props.isLoadingOlderMessages}
        onLoadOlderMessages={props.onLoadOlderMessages}
        availableModels={transcript.availableModels}
        roles={transcript.roles}
        status={props.status}
        latestRun={transcript.latestRun}
        droppedMessages={props.droppedMessages}
        onFollowUp={transcript.onFollowUp}
        displayedError={transcript.displayedError}
        onInspectContext={props.onInspectContext}
        targetSeq={targetSeq}
      />
    </ChatMarkdownGate>
  );
}
