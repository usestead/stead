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

import { type FailureNoticeStatus } from '../db/schema';
import { loadPackagedTemplate } from '../prompts/template-engine';
import { formatChatLocator } from './chat-locator';
import { chatTitleLabel } from './chat-row';
import {
  isContextItemPart,
  type AuthoredContextItemPart,
} from './context-item';
import { createRenderedContextItem } from './context-item-shared';

/** The payload fields that only some kinds have; an absent one is not stored. */
type ContentPayload = {
  readonly body?: string;
  readonly replyLocator?: string;
  readonly endedRunStatus?: FailureNoticeStatus;
  readonly artifactLocator?: string;
  readonly omittedCharacters?: number;
};

const renderChatMessage = loadPackagedTemplate<
  ContentPayload & {
    readonly senderLocator: string;
    readonly title: string;
    readonly started: boolean;
    readonly relayPromised: boolean;
    readonly written: boolean;
    readonly relay: boolean;
    readonly failure: boolean;
    readonly writeOffered: boolean;
    readonly subagent: boolean;
  }
>(__dirname, 'chat-message');

/** What a Chat-to-Chat message holds, by its kind. */
export type ChatMessageContent =
  | {
      readonly kind: 'written';
      readonly body: string;
      /** Whether it answers the first message that started its turn. */
      readonly writeBack: boolean;
    }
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

export type ChatMessage = ChatMessageContent & {
  readonly senderChatId: string;
  readonly sourceRunId: string;
  /** The title of the sender Chat at the write; null for a Chat without one. */
  readonly title: string | null;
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
  /** The artifact that holds the full body of a written message, if any. */
  readonly artifactLocator: string | undefined;
  /** Whether the tool catalog of the Run offers `write`. */
  readonly writeOffered: boolean;
  /** Whether the message is the task that this Chat was created for. */
  readonly subagent: boolean;
}): AuthoredContextItemPart {
  const { message, started, writeOffered, subagent } = input;
  const { kind, senderChatId, sourceRunId, title } = message;
  const content = contentPayload(message, input.artifactLocator);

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
      ...content,
      ...(subagent && { subagent }),
    },
    body: renderChatMessage({
      ...content,
      senderLocator: formatChatLocator(senderChatId),
      started,
      relayPromised:
        started && message.kind === 'written' && !message.writeBack,
      title: escapeChatMessageTags(chatTitleLabel(title)),
      ...kindFlags(kind),
      body: escapeChatMessageTags(
        neutralizeReservedDelimiters(content.body ?? ''),
      ),
      writeOffered,
      subagent,
    }),
  });
}

/** The template has no comparison, so each kind is a flag of its own. */
const kindFlags = (kind: ChatMessage['kind']) => ({
  written: kind === 'written',
  relay: kind === 'relay',
  failure: kind === 'failure',
});

function contentPayload(
  message: ChatMessage,
  artifactLocator: string | undefined,
): ContentPayload {
  if (message.kind === 'failure') {
    return { endedRunStatus: message.endedRunStatus };
  }

  const body = chatMessageHead(message.body);
  const omitted = message.body.length - body.length;

  return {
    body,
    ...(message.kind === 'relay' && {
      replyLocator: formatChatLocator(message.senderChatId, message.replySeq),
    }),
    ...(artifactLocator !== undefined && { artifactLocator }),
    // Without an artifact, the count is all that the stored item says of the cut.
    ...(artifactLocator === undefined &&
      omitted > 0 && { omittedCharacters: omitted }),
  };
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
