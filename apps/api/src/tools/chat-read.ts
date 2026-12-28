import { ChatReadRepository } from '../chats/chat-read-repository';
import {
  CHAT_NOT_FOUND,
  parseChatLocator,
  type ChatLocator,
} from '../chats/chat-locator';
import { parseChatDateWindow, type ChatDateWindow } from '../chats/date-window';
import { loadPackagedTemplate } from '../prompts/template-engine';
import { readChatMessage } from './chat-read/chat-read-message';
import { readChatIndex } from './chat-read/chat-read-index';
import { readChatCollection } from './chat-read/chat-read-collection';
import { readChatDateCollection } from './chat-read/chat-read-date-collection';
import { error, nativeError } from './chat-read/chat-read-utils';
import { type NativeCall } from './locator-reader';
import { type ToolContext, type ToolResult } from './types';

const renderRefusal = loadPackagedTemplate<{
  edit?: boolean;
  no_sender?: boolean;
}>(__dirname, 'chat-locator-refusal');

export async function readChatResource(
  context: ToolContext,
  operation: 'read' | 'edit',
  locator: string,
): Promise<ToolResult> {
  if (operation !== 'read')
    return error('unsupported_operation', renderRefusal({ edit: true }));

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

  if (!context.userId.trim()) return error('not_found', CHAT_NOT_FOUND);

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

/** A `write` on a Chat locator sends a Chat-to-Chat message (chat-messaging). */
export function writeChatResource(
  context: ToolContext,
  input: Extract<NativeCall, { operation: 'write' }>['input'],
): Promise<ToolResult> {
  return (
    context.writeChatMessage?.(context, input) ??
    Promise.resolve(
      error('executor_unavailable', renderRefusal({ no_sender: true })),
    )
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
