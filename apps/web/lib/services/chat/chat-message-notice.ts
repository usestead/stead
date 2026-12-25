import { z } from "zod";

import { contextItemEnvelope, isUuid } from "./context-item-envelope";

const chatMessagePayloadSchema = z.object({
  kind: z.literal("written"),
  // The transcript links to this Chat, so it must be an id and not a path.
  senderChatId: z.string().refine(isUuid),
  title: z.string().nullable(),
  body: z.string(),
  artifactLocator: z.string().exactOptional(),
  omittedCharacters: z.number().int().positive().exactOptional(),
});

/** What the transcript renders of a Chat-to-Chat message. The title and the
 *  body are text of another Chat's model: render them as plain text only. */
export type ChatMessagePayload = z.infer<typeof chatMessagePayloadSchema>;

/** The API-authored item of a written Chat-to-Chat message. */
export type ChatMessageNoticePart = {
  type: "data-context";
  data: {
    v: 1;
    producer: "chat-message";
    form: "notice";
    runId: string;
    payload: ChatMessagePayload;
    text?: string;
  };
};

/** Validate only rendered fields; other payload fields stay unread. */
export function isChatMessageNoticePart(
  value: unknown,
): value is ChatMessageNoticePart {
  const envelope = contextItemEnvelope(value, "chat-message");

  return (
    envelope !== undefined &&
    chatMessagePayloadSchema.safeParse(envelope.payload).success
  );
}

/** The sender Chat's title at the time of the write, or a placeholder. */
export function senderChatTitle(title: string | null): string {
  return title ?? "Untitled Chat";
}
