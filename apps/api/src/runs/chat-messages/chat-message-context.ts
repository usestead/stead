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
  type ChatMessage,
} from '../../chats/chat-message-item';
import { ChatMessageDeliveriesRepository } from '../../chats/chat-message-deliveries.repository';
import {
  isContextItemPart,
  type AuthoredContextItemPart,
} from '../../chats/context-item';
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
    readonly userMessage: { readonly id: string };
  };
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

  const authored = input.triggerParts.some(
    (part) => isContextItemPart(part) && part.data.producer === 'chat-message',
  );

  if (authored) return context;

  const { run } = input;

  const deliveries = await new ChatMessageDeliveriesRepository(
    input.tx,
  ).listDeliveredFor(run.chatId, run.userId, run.userMessage.id);

  for (const { item: delivery, started } of deliveries) {
    const message = messageOf(delivery);
    const seq = await reserveBodyArtifact(input, message.body);

    if (seq !== undefined) {
      context.artifacts.push({
        seq,
        deliveryId: delivery.id,
        body: message.body,
        maxBytes: input.maxBytes,
      });
    }

    context.items.push(
      createChatMessageItem({
        runId: run.runId,
        message,
        started,
        artifactLocator:
          seq === undefined
            ? undefined
            : formatArtifactLocator(WRITE_TOOL, seq),
        writeOffered: input.offeredToolIds.includes(WRITE_TOOL),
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
 * The reserved number for a body that does not fit inline, or undefined when
 * the item holds the whole body, the store cannot hold it, or this Run cannot
 * `read` it. The `read` group is judged on the allocated locator, because a
 * rule can name one number.
 */
async function reserveBodyArtifact(
  input: ChatMessageContextInput,
  body: string,
): Promise<number | undefined> {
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

  return decision?.decision === 'allow' ? seq : undefined;
}

/** The message fields of a `chat` row, which its check constraint requires. */
function messageOf(delivery: ChatDelivery): ChatMessage {
  const { messageKind, senderRef, sourceRunId, messageBody } = delivery;

  if (
    messageKind === null ||
    senderRef === null ||
    sourceRunId === null ||
    messageBody === null
  ) {
    throw new TypeError(
      `Delivery ${delivery.id} is not a Chat-to-Chat message.`,
    );
  }

  return {
    kind: messageKind,
    senderChatId: senderRef,
    sourceRunId,
    title: delivery.messageTitle,
    body: messageBody,
  };
}
