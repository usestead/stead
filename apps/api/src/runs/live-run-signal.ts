/**
 * How a pending item of a Chat reaches the live Run that is not looking for it
 * (run-steering D6): a pointer to the worker that executes the Run, or a wake
 * of a Run that waits on background jobs.
 */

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
