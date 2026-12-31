/**
 * The Chat-to-Chat messages of one attempt (chat-messaging): the context items
 * its first dispatch stores, and the artifacts of the bodies that do not fit
 * inline. Preparation renders the items and reserves the artifact numbers. The
 * dispatch transaction stores both, so a Run that never dispatched leaves
 * neither, and its reserved numbers stay unused.
 */

import {
  chatMessageHead,
  createChatMessageItem,
  holdsChatMessageItem,
  type ChatMessage,
  type ChatMessageContent,
} from '../../chats/chat-message-item';
import { ChatMessageDeliveriesRepository } from '../../chats/chat-message-deliveries.repository';
import { type AuthoredContextItemPart } from '../../chats/context-item';
import { type ChatDelivery } from '../../db/schema';
import { type Db } from '../../db/tenant-db.service';
import { formatArtifactLocator } from '../../tools/artifact-locator';
import {
  ArtifactsRepository,
  commitArtifactInTransaction,
} from '../../tools/artifacts';
import { admitPermission } from '../../tools/permissions';
import { type ToolContext } from '../../tools/types';

/** The tool that made the content of a body artifact. */
const WRITE_TOOL = 'write';

/** What decides whether a Run can read an artifact back. */
export type RunPermissions = Pick<
  ToolContext,
  'permissionPolicy' | 'permissionMode'
>;

/** A full body the dispatch transaction stores under its reserved number. */
export type StagedMessageArtifact = {
  readonly seq: number;
  readonly deliveryId: string;
  readonly body: string;
  readonly maxBytes: number;
};

export type ChatMessageContext = {
  readonly items: Array<AuthoredContextItemPart>;
  readonly artifacts: Array<StagedMessageArtifact>;
};

type ChatMessageContextInput = {
  readonly tx: Db;
  readonly run: {
    readonly runId: string;
    readonly chatId: string;
    readonly userId: string;
    readonly userMessage: { readonly id: string; readonly seq: number };
  };
  /** Whether `task` created the Chat; its first message is then its task. */
  readonly subagent: boolean;
  /** The stored parts of the received message. */
  readonly triggerParts: ReadonlyArray<unknown>;
  /** The tool ids the catalog of this attempt offers. */
  readonly offeredToolIds: ReadonlyArray<string>;
  readonly permissions: RunPermissions;
  /** `tools.artifacts.maxBytes`. */
  readonly maxBytes: number;
};

/**
 * Author the messages delivered to the received message, once: a message that
 * already holds a `chat-message` item gets no second one. The lookup is by the
 * received message and not by the Run, so a follow-up Run authors the item
 * that an earlier Run of its turn never sent.
 */
export async function createChatMessageContext(
  input: ChatMessageContextInput,
): Promise<ChatMessageContext> {
  const context: ChatMessageContext = { items: [], artifacts: [] };

  if (holdsChatMessageItem(input.triggerParts)) return context;

  const { run } = input;

  const deliveries = await new ChatMessageDeliveriesRepository(
    input.tx,
  ).listDeliveredFor(run.chatId, run.userId, run.userMessage.id);

  const task = input.subagent && run.userMessage.seq === 1;

  for (const { item: delivery, started } of deliveries) {
    const message = messageOf(delivery);
    const artifact = await stageBodyArtifact(input, delivery.id, message);

    if (artifact) context.artifacts.push(artifact);

    context.items.push(
      createChatMessageItem({
        runId: run.runId,
        message,
        started,
        artifactLocator:
          artifact && formatArtifactLocator(WRITE_TOOL, artifact.seq),
        writeOffered: input.offeredToolIds.includes(WRITE_TOOL),
        subagent: task && started,
      }),
    );
  }

  return context;
}

/** Store the staged bodies, inside the dispatch transaction. */
export async function storeMessageArtifacts(
  tx: Db,
  run: ChatMessageContextInput['run'],
  artifacts: ReadonlyArray<StagedMessageArtifact>,
): Promise<void> {
  for (const { seq, deliveryId, body, maxBytes } of artifacts) {
    await commitArtifactInTransaction(
      tx,
      {
        chatId: run.chatId,
        userId: run.userId,
        runId: run.runId,
        // No tool call of this Run made the content; the delivery names it.
        toolCallId: deliveryId,
        toolName: WRITE_TOOL,
        complete: true,
        parts: [{ contentType: 'text/plain', content: Buffer.from(body) }],
      },
      seq,
      maxBytes,
    );
  }
}

/**
 * The artifact of a written body that does not fit inline, or undefined when
 * the item holds the whole body, the store cannot hold it, or this Run cannot
 * `read` it. The `read` group is judged on the allocated locator, because a
 * rule can name one number. A fallback relay gets none: its item names the
 * reply in the sender Chat.
 */
async function stageBodyArtifact(
  input: ChatMessageContextInput,
  deliveryId: string,
  message: ChatMessage,
): Promise<StagedMessageArtifact | undefined> {
  if (message.kind !== 'written') return undefined;

  const { body } = message;

  if (
    chatMessageHead(body) === body ||
    !input.offeredToolIds.includes('read') ||
    Buffer.byteLength(body) > input.maxBytes
  ) {
    return undefined;
  }

  const seq = await new ArtifactsRepository(input.tx).nextSeq(
    input.run.chatId,
    input.run.userId,
  );

  if (seq === undefined) return undefined;

  const decision = admitPermission(input.permissions, (evaluate) =>
    evaluate({
      toolId: 'read',
      args: { path: formatArtifactLocator(WRITE_TOOL, seq) },
    }),
  );

  return decision?.decision === 'allow'
    ? { seq, deliveryId, body, maxBytes: input.maxBytes }
    : undefined;
}

/** The message fields of a `chat` row, which its check constraint requires. */
function messageOf(delivery: ChatDelivery): ChatMessage {
  const { senderRef, sourceRunId } = delivery;
  const content = contentOf(delivery);

  if (content === undefined || senderRef === null || sourceRunId === null) {
    throw new TypeError(
      `Delivery ${delivery.id} is not a Chat-to-Chat message.`,
    );
  }

  return {
    ...content,
    senderChatId: senderRef,
    sourceRunId,
    title: delivery.messageTitle,
  };
}

function contentOf({
  messageKind: kind,
  messageBody: body,
  writeBack,
  replySeq,
  endedRunStatus,
}: ChatDelivery): ChatMessageContent | undefined {
  if (kind === 'failure') {
    return endedRunStatus === null ? undefined : { kind, endedRunStatus };
  }

  if (kind === null || body === null) return undefined;

  if (kind === 'written') return { kind, body, writeBack };

  return replySeq === null ? undefined : { kind, body, replySeq };
}
