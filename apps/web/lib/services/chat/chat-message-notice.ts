import { z } from "zod";

import { contextItemEnvelope, isUuid } from "./context-item-envelope";

const senderFields = {
  // The transcript links to this Chat, so it must be an id and not a path.
  senderChatId: z.string().refine(isUuid),
  title: z.string().nullable(),
};

const bodyFields = {
  body: z.string(),
  omittedCharacters: z.number().int().positive().exactOptional(),
};

const chatMessagePayloadSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("written"),
    ...senderFields,
    ...bodyFields,
    artifactLocator: z.string().exactOptional(),
  }),
  z.object({
    kind: z.literal("relay"),
    ...senderFields,
    ...bodyFields,
    replyLocator: z.string(),
  }),
  z.object({
    kind: z.literal("failure"),
    ...senderFields,
    endedRunStatus: z.enum(["failed", "expired"]),
  }),
]);

/** What the transcript renders of a Chat-to-Chat message. The title and the
 *  body are text of another Chat's model: render them as plain text only. */
export type ChatMessagePayload = z.infer<typeof chatMessagePayloadSchema>;

/** The kinds with a body: a written message and a fallback relay. */
export type ChatMessageBodyPayload = Exclude<
  ChatMessagePayload,
  { kind: "failure" }
>;

/** The API-authored item of a Chat-to-Chat message of any kind. */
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
