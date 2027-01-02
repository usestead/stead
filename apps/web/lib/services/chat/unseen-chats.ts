import type { ChatResponse } from "./queries";

/** Whether the owner still has to look at this Chat. Archiving puts it away. */
export function isUnseenChat(chat: ChatResponse): boolean {
  return chat.archivedAt === null && (chat.unseenRun ?? null) !== null;
}

/**
 * The first Chat with an unseen outcome below the open one, in the order the
 * sidebar shows, continuing at the top. `rows` is Pinned, then the list.
 */
export function nextUnseenChatId(
  rows: ReadonlyArray<ChatResponse>,
  openChatId: string | undefined,
): string | undefined {
  const open = rows.findIndex((chat) => chat.id === openChatId);

  return [...rows.slice(open + 1), ...rows.slice(0, open + 1)].find(
    (chat) => chat.id !== openChatId && isUnseenChat(chat),
  )?.id;
}
