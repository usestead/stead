"use client";

import { useMe } from "@/lib/services/auth/queries";
import type { StartLocationPrefill } from "@/lib/services/project/start-location-link";

import { ChatComposerBody } from "../../components/composer/chat-composer";
import { useChatCreation } from "../../components/session/use-chat-creation";
import { usePromptDraft } from "../../components/composer/use-prompt-draft";
import { useComposerAttachments } from "../../components/composer/use-composer-attachments";
import { useDraftChatSelection } from "../../components/session/use-chat-displayed-selection";

type ProjectPromptInputProps = {
  projectId: string;
  projectName: string;
  /** The deep link's or entry point's pre-fill; the page keys the composer by it. */
  initial?: StartLocationPrefill | null;
};

/** A new Chat composer whose Project cannot be changed. */
export function ProjectPromptInput(props: ProjectPromptInputProps) {
  const { projectId, projectName, initial = null } = props;
  const composerChatId = `project:${projectId}`;
  const ownerId = useMe().data?.id;

  const [input, setInput, draftStorage] = usePromptDraft(
    composerChatId,
    ownerId,
  );

  const attachments = useComposerAttachments();
  useDraftChatSelection(composerChatId);

  const creation = useChatCreation({
    projectId,
    composerChatId,
    input,
    ownerId,
    captureDraft: draftStorage.capture,
    attachments,
    initial,
  });

  return (
    <ChatComposerBody
      {...creation}
      chatId={composerChatId}
      input={input}
      onInputChange={setInput}
      status="ready"
      onStop={() => {}}
      disabled={creation.pending || ownerId === undefined}
      attachments={attachments}
      project={{
        projects: [],
        selected: { id: projectId, name: projectName },
        onSelect: () => {},
        locked: true,
      }}
    />
  );
}
