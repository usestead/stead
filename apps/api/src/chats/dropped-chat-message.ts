import { isRecord, isString } from '@workspace/runtime-safety';

import { type ChatMessageKind } from '../db/schema';

/** The Chat-to-Chat messages that Stead itself sends, and can thus drop. */
export const droppedChatMessageKinds = [
  'relay',
  'failure',
] as const satisfies ReadonlyArray<ChatMessageKind>;

/** Why Stead dropped a fallback relay or a failure notice. */
export const chatMessageDropReasons = [
  'chat_not_found',
  'chat_archived',
  'unavailable',
  'write_chain_limit',
] as const;

export type ChatMessageDropReason = (typeof chatMessageDropReasons)[number];

/** The payload of a `chat_message.dropped` Run event. */
export type DroppedChatMessage = {
  kind: (typeof droppedChatMessageKinds)[number];
  reason: ChatMessageDropReason;
  /** The Chat that the relay or the notice was for. It can be deleted. */
  recipientChatId: string;
  recipientTitle: string | null;
};

/** The dropped message of an event payload, or undefined for another shape. */
export function parseDroppedChatMessage(
  payload: unknown,
): DroppedChatMessage | undefined {
  if (!isRecord(payload)) return undefined;

  const { recipientChatId, recipientTitle } = payload;
  const kind = droppedChatMessageKinds.find((k) => k === payload.kind);
  const reason = chatMessageDropReasons.find((r) => r === payload.reason);

  if (
    kind === undefined ||
    reason === undefined ||
    !isString(recipientChatId) ||
    !(recipientTitle === null || isString(recipientTitle))
  )
    return undefined;

  return { kind, reason, recipientChatId, recipientTitle };
}
