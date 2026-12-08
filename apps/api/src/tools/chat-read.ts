import { ChatReadRepository } from '../chats/chat-read-repository';
import { parseChatLocator, type ChatLocator } from '../chats/chat-locator';
import { parseChatDateWindow, type ChatDateWindow } from '../chats/date-window';
import { readChatMessage } from './chat-read/chat-read-message';
import { readChatIndex } from './chat-read/chat-read-index';
import { readChatCollection } from './chat-read/chat-read-collection';
import { readChatDateCollection } from './chat-read/chat-read-date-collection';
import { error, nativeError } from './chat-read/chat-read-utils';
import { type ToolContext, type ToolResult } from './types';

const CLOSED_NOT_FOUND = 'The Chat resource was not found.';

export async function readChatResource(
  context: ToolContext,
  operation: 'read' | 'edit' | 'write',
  locator: string,
): Promise<ToolResult> {
  if (operation !== 'read')
    return error('unsupported_operation', 'Chat resources are read-only.');
  let parsed: ChatLocator;

  try {
    parsed = parseChatLocator(locator);
  } catch (error) {
    return nativeError(error, 'invalid_path');
  }

  let dateWindow: ChatDateWindow | undefined;

  if (parsed.selector?.[0]?.toUpperCase() === 'D') {
    try {
      dateWindow = parseChatDateWindow(parsed.selector) ?? undefined;
    } catch (error) {
      return nativeError(error, 'invalid_selector');
    }

    if (parsed.kind === 'message')
      return error(
        'invalid_selector',
        'Message locators do not accept date selectors.',
      );
  }

  if (!context.userId.trim()) return error('not_found', CLOSED_NOT_FOUND);

  return context.ownerDb.run(
    (tx) =>
      readOwnedResource(
        new ChatReadRepository(tx),
        context.userId,
        parsed,
        dateWindow,
      ),
    { isolationLevel: 'repeatable read' },
  );
}

function readOwnedResource(
  repository: ChatReadRepository,
  owner: string,
  parsed: ChatLocator,
  dateWindow?: ChatDateWindow,
): Promise<ToolResult> {
  if (parsed.kind === 'collection' && dateWindow)
    return readChatDateCollection(repository, owner, parsed.selector!);

  if (parsed.kind === 'collection')
    return readChatCollection(repository, owner, parsed.selector);

  if (parsed.kind === 'index')
    return readChatIndex({
      repository,
      owner,
      chatId: parsed.chatId,
      path: parsed.locator,
      selector: parsed.selector,
      dateWindow,
    });

  return readChatMessage({
    repository,
    owner,
    chatId: parsed.chatId,
    seq: parsed.messageSeq,
    path: parsed.locator,
    selector: parsed.selector,
  });
}
