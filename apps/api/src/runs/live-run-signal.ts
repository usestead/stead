/**
 * How a pending item of a Chat reaches the live Run that is not looking for it
 * (run-steering D6): a pointer to the worker that executes the Run, or a wake
 * of a Run that waits on background jobs.
 */

import { ChatMessageDeliveriesRepository } from '../chats/chat-message-deliveries.repository';
import { type Run } from '../db/schema';
import { type Db } from '../db/tenant-db.service';
import { notifyRunControl } from './run-control';
import { type RunWaitService } from './run-wait.service';
import { RunsRepository } from './runs-repository';

type ChatOwner = { readonly chatId: string; readonly userId: string };

type SignalKind = 'steer' | 'interrupt';

type RunWaker = Pick<RunWaitService, 'wakeForChatInTransaction'>;

/**
 * Tells the process that executes the Chat's live Run about a pending `steer`
 * or `interrupt` item. Called in the transaction that stores or changes the
 * item, so the pointer is delivered on commit only; the listener confirms the
 * item itself (run-steering D6).
 */
export async function notifyLiveRunSteering(
  tx: Db,
  chat: ChatOwner,
  kind: SignalKind,
  runWait: RunWaker,
): Promise<void> {
  const live = await new RunsRepository(tx).findActiveByChatId(
    chat.chatId,
    chat.userId,
  );

  if (live) await signalRun(tx, live, kind, runWait);
}

/**
 * Signals the live Run of the Chat as a steer of the owner does, when that Run
 * can take the Chat-to-Chat message `itemId`, or any pending one without an id
 * (chat-messaging). A wake checks no item, so a message that is not eligible
 * must stop here. The caller holds the lock of the Chat, which the move to a
 * wait also takes, so no Run starts to wait beside the message. Returns whether
 * the live Run takes the message, or undefined for a Chat with no live Run.
 */
export async function signalEligibleMessage(
  tx: Db,
  chat: ChatOwner,
  runWait: RunWaker,
  itemId?: string,
): Promise<boolean | undefined> {
  const live = await new RunsRepository(tx).findActiveByChatId(
    chat.chatId,
    chat.userId,
  );

  if (!live) return undefined;

  // A Run that the owner stopped takes nothing at its next boundary.
  if (live.cancelRequestedAt !== null) return false;

  const eligible = await new ChatMessageDeliveriesRepository(tx).hasEligible(
    live,
    itemId,
  );

  if (eligible) await signalRun(tx, live, 'steer', runWait);

  return eligible;
}

async function signalRun(
  tx: Db,
  live: Run,
  kind: SignalKind,
  runWait: RunWaker,
): Promise<void> {
  // Only its deadline, a cancellation, and the next candidate wake this wait.
  if (live.status === 'awaiting_quota') return;

  if (live.status === 'awaiting_jobs' && live.awaiting?.kind === 'jobs') {
    await runWait.wakeForChatInTransaction(tx, {
      chatId: live.chatId,
      userId: live.userId,
      kind,
    });

    return;
  }

  await notifyRunControl(tx, { runId: live.id, kind });
}
