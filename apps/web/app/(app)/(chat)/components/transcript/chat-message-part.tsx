"use client";

import { useCallback, useSyncExternalStore } from "react";

import { useQueryClient } from "@tanstack/react-query";
import { ChevronDownIcon, MessagesSquareIcon } from "lucide-react";
import Link from "next/link";

import { Button } from "@workspace/ui/components/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@workspace/ui/components/collapsible";
import { ScrollRegion } from "@workspace/ui/components/custom/scroll-region";
import {
  Marker,
  MarkerContent,
  MarkerIcon,
} from "@workspace/ui/components/marker";

import { getApiErrorStatus } from "@/lib/api/errors";
import {
  senderChatTitle,
  type ChatMessagePayload,
} from "@/lib/services/chat/chat-message-notice";
import { chatQueryKeys, useChatQuery } from "@/lib/services/chat/queries";

/** Whether the cache holds the Chat. A deletion removes the cached Chat and
 *  tells no mounted reader of it, so this listens to the cache itself. */
function useChatIsCached(chatId: string): boolean {
  const queryClient = useQueryClient();

  const subscribe = useCallback(
    (onChange: () => void) => queryClient.getQueryCache().subscribe(onChange),
    [queryClient],
  );

  return useSyncExternalStore(
    subscribe,
    () => queryClient.getQueryData(chatQueryKeys.detail(chatId)) !== undefined,
    () => false,
  );
}

/** The stored title of the sender Chat, as a link once a read finds that Chat.
 *  A failed read keeps the data of an earlier one, so a 404 counts too. */
function SenderChat({
  senderChatId,
  title,
}: Pick<ChatMessagePayload, "senderChatId" | "title">) {
  const { error } = useChatQuery(senderChatId);
  const cached = useChatIsCached(senderChatId);
  const label = senderChatTitle(title);

  if (!cached || getApiErrorStatus(error) === 404) return label;

  return (
    <Link href={`/chat/${senderChatId}`} prefetch={false}>
      {label}
    </Link>
  );
}

/** Opens and closes the body. It names the sender, so the notices of one
 *  transcript stay apart. */
function BodyTrigger({ title }: Pick<ChatMessagePayload, "title">) {
  return (
    <CollapsibleTrigger
      render={<Button variant="ghost" size="icon-xs" />}
      className="group/chat-message ml-auto"
    >
      <ChevronDownIcon
        aria-hidden="true"
        className="transition-transform group-data-[panel-open]/chat-message:rotate-180"
      />
      <span className="sr-only">
        Message text from {senderChatTitle(title)}
      </span>
    </CollapsibleTrigger>
  );
}

/** What the owner reads under a body that Stead cut, if it cut one. */
function cutLine({
  artifactLocator,
  omittedCharacters,
}: ChatMessagePayload): string | null {
  if (artifactLocator !== undefined) {
    return `Only the start is shown. The full message was stored as ${artifactLocator}.`;
  }

  if (omittedCharacters === undefined) return null;

  // A fixed locale: the server and the browser must render the same text.
  const count = omittedCharacters.toLocaleString("en-US");

  return `Only the start is shown. Characters left out: ${count}.`;
}

/**
 * A Chat-to-Chat message that reached this Chat: who sent it, and its body on
 * demand. The model of another Chat wrote the title and the body, so both
 * render as plain text: no Markdown, no HTML, and no link made from them.
 *
 * @summary a notice for a message that another Chat sent
 */
export function ChatMessagePart({ payload }: { payload: ChatMessagePayload }) {
  const cut = cutLine(payload);

  return (
    <Collapsible className="my-1 w-full">
      <Marker variant="border">
        <MarkerIcon>
          <MessagesSquareIcon aria-hidden="true" />
        </MarkerIcon>
        <MarkerContent>
          Message from{" "}
          <SenderChat
            senderChatId={payload.senderChatId}
            title={payload.title}
          />
        </MarkerContent>
        <BodyTrigger title={payload.title} />
      </Marker>
      <CollapsibleContent>
        <div className="flex flex-col gap-2 pt-2">
          <ScrollRegion label="Message text">
            <p className="text-sm wrap-anywhere whitespace-pre-wrap">
              {payload.body}
            </p>
          </ScrollRegion>
          {cut !== null && (
            <p className="text-xs wrap-anywhere text-muted-foreground">{cut}</p>
          )}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}
