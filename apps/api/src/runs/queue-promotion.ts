/**
 * Promotion of a pending `queue` item (run-steering D5). The transaction that
 * settles a Run `completed` takes the Chat's first pending queue item, stores
 * it as a user message under the item's id, and creates its Run under the
 * item's named selector and the Chat's stored selection (writer `derived`).
 * The caller dispatches the returned job after the commit.
 */

import { BadRequestException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

import { ChatDeliveriesRepository } from '../chats/chat-deliveries.repository';
import { ChatMessageDeliveriesRepository } from '../chats/chat-message-deliveries.repository';
import { QueuePauseRepository } from '../chats/queue-pause-repository';
import {
  isCompactCommand,
  parseChatCommand,
  validateCompactCommand,
} from '../chats/commands';
import { ChatsRepository, MessagesRepository } from '../chats/chats-repository';
import {
  createCompactionRun,
  createRunForMessage,
  runSelectionFields,
  type RunSelection,
} from '../chats/run-creation';
import { toRunUserMessage } from '../chats/chat-message-parts';
import { storeSelectionUpdate } from '../chats/selection-update';
import {
  type Chat,
  type ChatDelivery,
  type ChatDeliverySettings,
  type Message,
  type Run,
  type ChatModelSelection,
} from '../db/schema';
import { type Db } from '../db/tenant-db.service';
import { type EffortPolicy } from '../models/model-selection';
import {
  resolveSendSettings,
  type ModelSelectionValidator,
  type ResolvedSendSettings,
} from '../models/models.service';
import { type RunJob } from './run-queues';
import { markCompactItemsDelivered } from './compaction/mark-compact-items-delivered';
import type { PermissionMode } from '../db/schema/permission-mode';

/** The item left `pending` between the locked read and its delivery. */
class ItemNoLongerPending extends Error {}

/**
 * The selection one pending item starts its Run with, resolved by the caller
 * that owns the Chat row lock. `modelId` is the served model the Run and its
 * job record; `effort` is both the served effort and the selection's effort.
 * {@link resolveItemRunSettings} returns the full settings, whose
 * `nextSelection` is the only write a derived creator may make: the removal of
 * a hold its admission dropped.
 */
export type ItemRunResolution = RunSelection;

/**
 * Start the Run of the first pending queue item of the completed Run's Chat.
 * The Run row is already settled in `tx`; the Chat row lock taken here comes
 * after it, the codebase lock order. The lock also serializes with admission,
 * so an item admitted during the Run is either seen here or admitted after the
 * commit into an idle Chat. While the queue is paused nothing starts, also
 * after a Run that a host message started. When the completion starts no Run
 * and an owner item stays pending, because its settings no longer validate or
 * the Chat is archived, the queue is paused until the owner acts.
 *
 * The lock is unconditional: skipping it on an empty queue would strand an
 * item admitted concurrently into an idle Chat. Run then Chat stays the lock
 * order. A send waits at most on the Chat row or answers 409 while the Run is
 * active; it does not wait on the Run row this transaction holds. One pair can
 * still deadlock: a dead-letter expiry and a send's own expiry of the same Run
 * lock the same rows in opposite order. Postgres detects it (40P01) and aborts
 * one transaction; the other proceeds.
 */
export async function promoteNextQueueItem(
  tx: Db,
  input: {
    completed: Run;
    preferCompactSteer?: true;
    models: ModelSelectionValidator;
    enabledPermissionModes: ReadonlyArray<PermissionMode>;
  },
): Promise<RunJob | undefined> {
  const { chatId, userId } = input.completed;
  // The locked Chat row decides: a missing or archived Chat and a paused queue
  // promote nothing.
  const chat = await new ChatsRepository(tx).lock(chatId, userId);

  if (!chat || chat.queuePausedAt !== null) return undefined;

  const job =
    chat.archivedAt === null
      ? await startNextQueueItem(tx, chat, input)
      : undefined;

  if (job === undefined)
    await new QueuePauseRepository(tx).pause(chatId, userId);

  return job;
}

async function startNextQueueItem(
  tx: Db,
  chat: Chat,
  input: Omit<Parameters<typeof promoteNextQueueItem>[1], 'completed'>,
): Promise<RunJob | undefined> {
  const { id: chatId, ownerUserId: userId } = chat;
  const deliveries = new ChatDeliveriesRepository(tx);

  const commands = input.preferCompactSteer
    ? (await deliveries.lockPendingSteering(chatId, userId)).filter(
        isCompactCommand,
      )
    : [];

  const item =
    commands[0] ?? (await deliveries.firstPendingQueueItem(chatId, userId));

  if (!item || item.settings === null) return undefined;

  const resolved = tryResolveItemRunSettings({
    models: input.models,
    enabledPermissionModes: input.enabledPermissionModes,
    settings: item.settings,
    stored: chat.modelSelection,
    now: await new ChatsRepository(tx).transactionNow(),
  });

  if (resolved === undefined) return undefined;

  return startPromotedItem(tx, { chat, item, resolved, commands });
}

async function startPromotedItem(
  tx: Db,
  input: {
    chat: { readonly id: string; readonly ownerUserId: string };
    item: ChatDelivery;
    resolved: ResolvedSendSettings;
    commands: ReadonlyArray<ChatDelivery>;
  },
): Promise<RunJob | undefined> {
  const { chat, item, resolved, commands } = input;

  try {
    return await tx.transaction(async (inner) => {
      const started = await startItemRun(inner, item, resolved);

      if (!started) return undefined;

      await storeSelectionUpdate(new ChatsRepository(inner), chat, resolved);

      if (commands.length > 1)
        await markCompactItemsDelivered(
          inner,
          commands.slice(1),
          item.ownerUserId,
          started.job.runId,
        );

      return started.job;
    });
  } catch (error) {
    if (
      error instanceof ItemNoLongerPending ||
      error instanceof BadRequestException
    )
      return undefined;

    throw error;
  }
}

/**
 * would be accepted with now. Each item's recorded effort is named; a job
 * notice's hold can supersede its effort when a fallback hold applies.
 */
export function resolveItemRunSettings(input: {
  models: ModelSelectionValidator;
  enabledPermissionModes: ReadonlyArray<PermissionMode>;
  settings: ChatDeliverySettings;
  stored: ChatModelSelection | null;
  /** How the item's recorded effort is read; `named` when omitted. */
  effortPolicy?: EffortPolicy;
  /** The starting transaction's `now()`, compared with a hold's `revertAt`. */
  now: Date;
}): ResolvedSendSettings {
  return resolveSendSettings(input.models, input.enabledPermissionModes, {
    stored: input.stored,
    request: {
      // An item that records the selector the Chat already stores is not a
      // pick: the owner's selection says the same role, so the item resolves
      // that selection and a fallback hold still applies (`background-jobs`:
      // "A notice uses the hold of the Chat"). A different selector serves the
      // Run; a derived creator never writes it over the owner's selection.
      selector:
        input.settings.selector === input.stored?.selector
          ? undefined
          : input.settings.selector,
      effort: input.settings.effort,
      ...(input.effortPolicy !== undefined && {
        effortPolicy: input.effortPolicy,
      }),
    },
    writer: 'derived',
    permissionMode: input.settings.permissionMode,
    now: input.now,
  });
}

/**
 * {@link resolveItemRunSettings} for a caller that starts nothing on a
 * refusal: an item whose settings no longer validate leaves the queue paused
 * and a notice unstarted, rather than failing the transaction that settled the
 * Run which triggered them.
 */
export function tryResolveItemRunSettings(
  input: Parameters<typeof resolveItemRunSettings>[0],
): ResolvedSendSettings | undefined {
  try {
    return resolveItemRunSettings(input);
  } catch {
    return undefined;
  }
}

/**
 * Start one pending item either as a message Run or, for `/compact`, as a
 * message-less compaction Run, under the resolution its caller made from the
 * Chat's stored selection.
 */
export async function startItemRun(
  tx: Db,
  item: ChatDelivery,
  resolved: ItemRunResolution,
): Promise<{ job: RunJob; delivered: ChatDelivery } | undefined> {
  if (item.settings === null) return undefined;

  const command = parseChatCommand(item.parts);

  if (command?.name === 'compact') {
    return startCompactItemRun(tx, item, command.argument, resolved);
  }

  return startMessageItemRun(tx, item, resolved);
}

async function startCompactItemRun(
  tx: Db,
  item: ChatDelivery,
  argument: string,
  resolved: ItemRunResolution,
): Promise<{ job: RunJob; delivered: ChatDelivery }> {
  const focus = validateCompactCommand(item.parts, argument);

  const run = await createCompactionRun(tx, {
    id: randomUUID(),
    chatId: item.chatId,
    userId: item.ownerUserId,
    ...runSelectionFields(resolved),
    focus,
    origin: item.settings?.origin ?? 'owner',
  });

  const delivered = await deliverPromotedItem(tx, item, { runId: run.id });

  return {
    delivered,
    job: {
      runId: run.id,
      chatId: item.chatId,
      userId: item.ownerUserId,
      modelId: resolved.modelId,
    },
  };
}

async function startMessageItemRun(
  tx: Db,
  item: ChatDelivery,
  resolved: ItemRunResolution,
): Promise<{ job: RunJob; delivered: ChatDelivery } | undefined> {
  const created = await createItemRun(tx, item, resolved);

  if (!created) return undefined;

  const { message, run } = created;
  await deliverPendingJobNotices(tx, item, message.id, run.id);
  await new ChatMessageDeliveriesRepository(tx).deliverEligible(
    run,
    message.id,
  );

  const delivered = await deliverPromotedItem(tx, item, {
    messageId: message.id,
    runId: run.id,
  });

  return {
    delivered,
    job: {
      runId: run.id,
      chatId: item.chatId,
      userId: item.ownerUserId,
      modelId: resolved.modelId,
      userMessage: toRunUserMessage(message),
    },
  };
}

/**
 * The promoted item's user message and its Run, in this transaction. The item
 * id is the message id, so a retried promotion finds the message it stored.
 */
async function createItemRun(
  tx: Db,
  item: ChatDelivery,
  resolved: ItemRunResolution,
): Promise<{ message: Message; run: Run } | undefined> {
  const message = await new MessagesRepository(tx).createUserMessageIfAbsent({
    id: item.id,
    chatId: item.chatId,
    senderUserId: item.ownerUserId,
    parts: item.parts,
  });

  if (!message) return undefined;

  const { run } = await createRunForMessage(
    tx,
    {
      userId: item.ownerUserId,
      chatId: item.chatId,
      ...runSelectionFields(resolved),
      origin: item.settings?.origin ?? 'owner',
      targetRunId: randomUUID(),
    },
    message,
  );

  return { message, run };
}

async function deliverPendingJobNotices(
  tx: Db,
  item: ChatDelivery,
  messageId: string,
  runId: string,
): Promise<void> {
  await new ChatDeliveriesRepository(tx).deliverPendingJobNotices(
    item.chatId,
    item.ownerUserId,
    { messageId, runId },
  );
}

/** Commit the promoted owner item and its held results to the same trigger. */
async function deliverPromotedItem(
  tx: Db,
  item: ChatDelivery,
  target: { messageId?: string; runId: string },
): Promise<ChatDelivery> {
  const deliveries = new ChatDeliveriesRepository(tx);

  const delivered = await deliveries.markDelivered(
    item.id,
    item.ownerUserId,
    target,
  );

  if (!delivered) throw new ItemNoLongerPending();

  return delivered;
}
