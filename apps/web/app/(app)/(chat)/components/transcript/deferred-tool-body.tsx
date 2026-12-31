"use client";

import { useQueryClient } from "@tanstack/react-query";
import type { DeferredToolContentValue } from "@workspace/ui/components/ai-elements/tool";
import { Button } from "@workspace/ui/components/button";
import { Skeleton } from "@workspace/ui/components/skeleton";
import type { DynamicToolUIPart, ToolUIPart, UIMessage } from "ai";
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import type { ToolCallBodyResponse } from "@/lib/api/generated/models";
import { getApiErrorStatus } from "@/lib/api/errors";
import { runIdFromMessageMetadata } from "@/lib/services/chat/history";
import { chatQueryKeys } from "@/lib/services/chat/queries";
import {
  isDeferredToolPart,
  useToolBody,
  withToolBody,
  type ToolBodySource,
} from "@/lib/services/chat/tool-bodies";

const ToolBodySourceContext = createContext<ToolBodySource | null>(null);

/** Names the stored reply whose tool rows are among `children`. */
export function ReplyToolBodies({
  chatId,
  message,
  children,
}: {
  chatId: string;
  message: UIMessage;
  children: ReactNode;
}) {
  const messageId = message.id;
  const runId = runIdFromMessageMetadata(message.metadata);

  const source = useMemo(
    () => ({ chatId, messageId, runId }),
    [chatId, messageId, runId],
  );

  return (
    <ToolBodySourceContext.Provider value={source}>
      {children}
    </ToolBodySourceContext.Provider>
  );
}

/**
 * What a tool row shows and what its panel waits for. A call that the history
 * shortened gives its previews to the closed row, and its body once the open
 * panel has loaded it.
 */
export function useToolRowPart(part: ToolUIPart | DynamicToolUIPart) {
  const source = useContext(ToolBodySourceContext);
  const [body, setBody] = useState<ToolCallBodyResponse | null>(null);
  const { toolCallId } = part;
  const deferred = isDeferredToolPart(part);

  const content = useMemo<DeferredToolContentValue>(
    () =>
      deferred && source !== null
        ? {
            loader: (
              <DeferredToolBody
                key={`${source.messageId}-${source.runId}-${toolCallId}`}
                source={source}
                toolCallId={toolCallId}
                onBody={setBody}
              />
            ),
            loaded: body !== null,
          }
        : null,
    [deferred, source, toolCallId, body],
  );

  return {
    shown: content !== null && body !== null ? withToolBody(part, body) : part,
    content,
  };
}

/** The reply was replaced since its history was read, so reads that again. */
function useHistoryReread(chatId: string, replaced: boolean) {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!replaced) return;
    void queryClient.invalidateQueries({
      queryKey: chatQueryKeys.messages(chatId),
    });
  }, [chatId, queryClient, replaced]);
}

/**
 * Reads one tool body while its row's panel is open, and hands it to the row.
 * It lives in the panel so that a closed row holds neither a query nor a body:
 * closing the row gives the body back to the cache, which drops it later.
 */
function DeferredToolBody({
  source,
  toolCallId,
  onBody,
}: {
  source: ToolBodySource;
  toolCallId: string;
  onBody: (body: ToolCallBodyResponse | null) => void;
}) {
  const { data, error, isFetching, refetch } = useToolBody(source, toolCallId);
  useHistoryReread(source.chatId, getApiErrorStatus(error) === 404);

  // Before paint: a body that is already in the cache never shows a loader.
  useLayoutEffect(() => {
    if (data === undefined) return;
    onBody(data);

    return () => onBody(null);
  }, [data, onBody]);

  if (data !== undefined) return null;

  if (error !== null && !isFetching) {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted-foreground">
          Couldn&apos;t load this result.
        </span>
        <Button size="sm" variant="outline" onClick={() => void refetch()}>
          Try again
        </Button>
      </div>
    );
  }

  return (
    <output className="flex flex-col gap-1.5" aria-label="Loading result">
      <Skeleton className="h-3 w-4/5" />
      <Skeleton className="h-3 w-3/5" />
    </output>
  );
}
