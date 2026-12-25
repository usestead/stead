import { MessagesSquareIcon } from "lucide-react";

import {
  Marker,
  MarkerContent,
  MarkerIcon,
} from "@workspace/ui/components/marker";

import type { DroppedChatMessageResponse } from "@/lib/api/generated/models";
import { otherChatTitle } from "@/lib/services/chat/chat-message-notice";
import { isUuid } from "@/lib/services/chat/context-item-envelope";
import { LinkedChatTitle } from "./chat-message-part";

const KIND_LABELS = {
  relay: "The final reply",
  failure: "The failure notice",
} as const satisfies Record<DroppedChatMessageResponse["kind"], string>;

const REASON_LABELS = {
  chat_not_found: "the Chat no longer exists",
  chat_archived: "the Chat was archived",
  unavailable: "the Chat could not start a Run",
  write_chain_limit: "the write chain reached its limit",
} as const satisfies Record<DroppedChatMessageResponse["reason"], string>;

/**
 * A fallback relay or a failure notice that Stead did not send when a Run of
 * this Chat ended, with the reason. The title is text of another Chat, so it
 * renders as plain text, and a Chat that no longer exists has no link.
 *
 * @summary a notice for a reply that did not reach another Chat
 */
export function DroppedMessageNotice({
  dropped: { kind, reason, recipientChatId, recipientTitle },
}: {
  dropped: DroppedChatMessageResponse;
}) {
  const linked = reason !== "chat_not_found" && isUuid(recipientChatId);

  return (
    <Marker variant="border" className="my-1">
      <MarkerIcon>
        <MessagesSquareIcon aria-hidden="true" />
      </MarkerIcon>
      <MarkerContent>
        {KIND_LABELS[kind]} did not go to{" "}
        {linked ? (
          <LinkedChatTitle chatId={recipientChatId} title={recipientTitle} />
        ) : (
          otherChatTitle(recipientTitle)
        )}
        : {REASON_LABELS[reason]}.
      </MarkerContent>
    </Marker>
  );
}
