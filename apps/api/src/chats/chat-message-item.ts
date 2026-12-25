/**
 * The `chat-message` context-item producer: a Chat-to-Chat message as the
 * model of the recipient Chat reads it (chat-messaging). Stead derives the
 * sender, the relation, and the way to write back from its own records. The
 * body and the title are text of another Chat, so both are neutralized here.
 */

import {
  cutStringAtCodePointBoundary,
  neutralizeReservedDelimiters,
  RESULT_TRUNCATE_CHARS,
} from '@workspace/runtime-safety';

import { type ChatMessageKind, type FailureNoticeStatus } from '../db/schema';
import { loadPackagedTemplate } from '../prompts/template-engine';
import { formatChatLocator } from './chat-locator';
import { chatTitleLabel } from './chat-row';
import {
  isContextItemPart,
  type AuthoredContextItemPart,
} from './context-item';
import { createRenderedContextItem } from './context-item-shared';

const renderChatMessage = loadPackagedTemplate<{
  readonly senderLocator: string;
  readonly title: string;
  readonly started: boolean;
  readonly body: string;
  readonly artifactLocator: string | undefined;
  readonly omittedCharacters: number | undefined;
  readonly writeOffered: boolean;
}>(__dirname, 'chat-message');

/** What a Chat-to-Chat message holds, by its kind. */
export type ChatMessageContent =
  | { readonly kind: 'written'; readonly body: string }
  | {
      readonly kind: 'relay';
      /** The visible text of the final reply. */
      readonly body: string;
      /** The message sequence of that reply in the sender Chat. */
      readonly replySeq: number;
    }
  | {
      readonly kind: 'failure';
      readonly endedRunStatus: FailureNoticeStatus;
    };

export type ChatMessage = {
  readonly kind: ChatMessageKind;
  readonly senderChatId: string;
  readonly sourceRunId: string;
  /** The title of the sender Chat at the write; null for a Chat without one. */
  readonly title: string | null;
  readonly body: string;
};

/** Whether a received message holds the items of its Chat-to-Chat messages. */
export function holdsChatMessageItem(parts: ReadonlyArray<unknown>): boolean {
  return parts.some(
    (part) => isContextItemPart(part) && part.data.producer === 'chat-message',
  );
}

/** The start of a body, up to the inline bound of a tool result. */
export function chatMessageHead(body: string): string {
  return cutStringAtCodePointBoundary(body, RESULT_TRUNCATE_CHARS);
}

export function createChatMessageItem(input: {
  readonly runId: string;
  readonly message: ChatMessage;
  /** Whether the message started the Run, or joined a Run it did not start. */
  readonly started: boolean;
  /** The artifact that holds the full body, when one is stored. */
  readonly artifactLocator: string | undefined;
  /** Whether the tool catalog of the Run offers `write`. */
  readonly writeOffered: boolean;
}): AuthoredContextItemPart {
  const { message, started, artifactLocator } = input;
  const { kind, senderChatId, sourceRunId, title } = message;
  const head = chatMessageHead(message.body);
  const omitted = message.body.length - head.length;

  // Without an artifact, the count is all that tells a reader of the cut.
  const omittedCharacters =
    artifactLocator === undefined && omitted > 0 ? omitted : undefined;

  return createRenderedContextItem({
    producer: 'chat-message',
    form: 'notice',
    runId: input.runId,
    payload: {
      kind,
      senderChatId,
      sourceRunId,
      relation: started ? 'started' : 'joined',
      title,
      body: head,
      ...(artifactLocator !== undefined && { artifactLocator }),
      ...(omittedCharacters !== undefined && { omittedCharacters }),
    },
    body: renderChatMessage({
      senderLocator: formatChatLocator(senderChatId),
      started,
      title: escapeChatMessageTags(chatTitleLabel(title)),
      body: escapeChatMessageTags(neutralizeReservedDelimiters(head)),
      artifactLocator,
      omittedCharacters,
      writeOffered: input.writeOffered,
    }),
  });
}

/**
 * Escape the `<` of each opening or closing `chat-message` tag token, so the
 * item holds one `<chat-message>` element. The name stays out of the shared
 * reserved set, which applies to every prompt and tool result.
 */
function escapeChatMessageTags(text: string): string {
  return text.replaceAll(
    /<(?=\s*(?:\/\s*)?chat-message(?![\w.:-]))/giu,
    '&lt;',
  );
}
