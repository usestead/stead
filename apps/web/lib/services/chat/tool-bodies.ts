/**
 * The bodies of large tool calls, which the owner history leaves out: a tool
 * part with `bodyDeferred: true` holds previews, and its full input, output, and
 * error text are read when the owner opens its row.
 */

import {
  useQuery,
  type QueryClient,
  type QueryFunctionContext,
} from "@tanstack/react-query";
import type { DynamicToolUIPart, ToolUIPart, UIMessage } from "ai";

import { readToolCallBody } from "../../api/generated/chats/chats";
import type { ToolCallBodyResponse } from "../../api/generated/models";
import { getApiErrorStatus } from "../../api/errors";
import { createAuthenticatedBrowserFetch } from "../../api/fetch";
import { runIdFromMessageMetadata } from "./history";
import { isToolUIPart } from "./tool-parts";

/** The stored reply whose calls a row shows, and the Run that wrote it. */
export type ToolBodySource = {
  chatId: string;
  messageId: string;
  /** Null for an old reply that recorded no Run. */
  runId: string | null;
};

// Not below `chatQueryKeys.messages(chatId)`: every query there is read as
// history pages. The Run is part of the key because a Regenerate reuses the
// message row, and a provider can reuse a call id.
export const toolBodyQueryKeys = {
  body: (source: ToolBodySource, toolCallId: string) =>
    [
      "tool-bodies",
      source.chatId,
      source.messageId,
      source.runId,
      toolCallId,
    ] as const,
};

type ToolBodyQueryKey = ReturnType<typeof toolBodyQueryKeys.body>;

type ToolPart = ToolUIPart | DynamicToolUIPart;

/** Whether the history left the body of this call out. */
export function isDeferredToolPart(part: ToolPart): boolean {
  return "bodyDeferred" in part && part.bodyDeferred === true;
}

/** The part with its loaded body in place of the previews. */
export function withToolBody<Part extends ToolPart>(
  part: Part,
  body: ToolCallBodyResponse,
): Part {
  return {
    ...part,
    input: body.input,
    output: body.output,
    errorText: body.errorText,
  };
}

const fetchToolBody = ({
  queryKey: [, chatId, messageId, runId, toolCallId],
  signal,
}: QueryFunctionContext<ToolBodyQueryKey>) =>
  readToolCallBody(
    encodeURIComponent(chatId),
    encodeURIComponent(messageId),
    encodeURIComponent(toolCallId),
    runId === null ? undefined : { runId },
    { signal },
    createAuthenticatedBrowserFetch(globalThis.fetch),
  );

/** A settled body never changes, so it is read once and kept while in use. */
export function useToolBody(source: ToolBodySource, toolCallId: string) {
  return useQuery({
    queryKey: toolBodyQueryKeys.body(source, toolCallId),
    queryFn: fetchToolBody,
    staleTime: Number.POSITIVE_INFINITY,
    // A missing body stays missing: the reply was replaced.
    retry: (failures, error) =>
      failures < 3 && getApiErrorStatus(error) !== 404,
  });
}

/**
 * Keeps the bodies that a live reply holds when its stored copy takes its place,
 * so a row that is open at that moment shows the same result without a read.
 */
export function seedToolBodies(
  queryClient: QueryClient,
  chatId: string,
  live: ReadonlyArray<UIMessage>,
  stored: ReadonlyArray<UIMessage>,
): void {
  // A live reply's id is the Run that produces it.
  const liveById = new Map(live.map((message) => [message.id, message]));

  // Newest first: a steered Run stores several replies, and the live one is the
  // last of them. An earlier one can have a call with the same id.
  for (const message of [...stored].reverse()) {
    if (liveById.has(message.id)) continue;
    const runId = runIdFromMessageMetadata(message.metadata);
    const source = runId === null ? undefined : liveById.get(runId);

    if (runId === null || source === undefined) continue;
    liveById.delete(runId);

    const calls = new Map(
      source.parts.flatMap((part) =>
        isToolUIPart(part) ? [[part.toolCallId, part] as const] : [],
      ),
    );

    for (const part of message.parts) {
      if (!isToolUIPart(part) || !isDeferredToolPart(part)) continue;
      const call = calls.get(part.toolCallId);

      if (call?.state !== "output-available" && call?.state !== "output-error")
        continue;

      queryClient.setQueryData<ToolCallBodyResponse>(
        toolBodyQueryKeys.body(
          { chatId, messageId: message.id, runId },
          part.toolCallId,
        ),
        toolCallBody(call),
      );
    }
  }
}

function toolCallBody(
  call: Extract<ToolPart, { state: "output-available" | "output-error" }>,
): ToolCallBodyResponse {
  // SAFETY: a live part's input and output were parsed from the Run stream's
  // JSON, and the response type is exactly "any JSON value".
  return {
    input: call.input,
    output: call.output,
    ...(call.errorText !== undefined && { errorText: call.errorText }),
  } as ToolCallBodyResponse;
}
