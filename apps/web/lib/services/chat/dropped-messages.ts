import type { UIMessage } from "ai";

import type { DroppedChatMessageResponse } from "../../api/generated/models";
import { runIdFromMessageMetadata, type ChatMessageResponse } from "./history";

/** The relays and notices that Stead dropped in one turn. */
export type DroppedMessagesOfTurn = {
  /** The message of the Run, or, when that message is not loaded, the reply to
   *  it or the last loaded reply that the Run wrote. */
  rowId: string;
  items: Array<DroppedChatMessageResponse>;
};

/** Groups what the loaded pages report. Two pages that split a turn report the
 *  same dropped message, and a repeated job can record it twice. */
export function groupDroppedMessages(
  dropped: ReadonlyArray<DroppedChatMessageResponse>,
  messages: ReadonlyArray<
    Pick<ChatMessageResponse, "id" | "inReplyTo" | "usage">
  >,
): Array<DroppedMessagesOfTurn> {
  const turns: Array<DroppedMessagesOfTurn> = [];
  const newestFirst = [...messages].reverse();

  for (const item of dropped) {
    const row =
      messages.find(({ id }) => id === item.messageId) ??
      messages.find(({ inReplyTo }) => inReplyTo === item.messageId) ??
      newestFirst.find((row) => runIdFromMessageMetadata(row) === item.runId);

    if (row === undefined) continue;

    const turn = turns.find(({ rowId }) => rowId === row.id);

    if (turn === undefined) {
      turns.push({ rowId: row.id, items: [item] });
    } else if (
      !turn.items.some(
        ({ runId, kind }) => runId === item.runId && kind === item.kind,
      )
    ) {
      turn.items.push(item);
    }
  }

  return turns;
}

/**
 * The dropped messages by the index of the last row of their turn. A live reply
 * has the id of its Run, so the turn gives the place, not the id of the reply.
 */
export function droppedMessagesAtTurnEnds(
  messages: ReadonlyArray<Pick<UIMessage, "id" | "role">>,
  turns: ReadonlyArray<DroppedMessagesOfTurn>,
): ReadonlyMap<number, ReadonlyArray<DroppedChatMessageResponse>> {
  const ends = new Map<number, ReadonlyArray<DroppedChatMessageResponse>>();

  for (const { rowId, items } of turns) {
    let end = messages.findIndex(({ id }) => id === rowId);

    if (end === -1) continue;

    while (messages[end + 1]?.role === "assistant") end += 1;

    ends.set(end, items);
  }

  return ends;
}
