import { type Run } from '../db/schema';
import { type Db } from '../db/tenant-db.service';
import { isWaitingRunStatus } from './run-status';
import { type RunWaitService } from './run-wait.service';
import { RunsRepository } from './runs-repository';

export type RunCancelRequest = {
  /** The Run, when this call recorded the request. */
  readonly requested: Run | undefined;
  /** The Run as it is now; undefined when it is missing or not owned. */
  readonly current: Run | undefined;
};

/**
 * Record a cancel request and send it to the process that executes the Run. A
 * Run in a wait has no process, so the request also wakes it to settle.
 */
export async function requestRunCancel(
  tx: Db,
  runWait: Pick<RunWaitService, 'wakeInTransaction'>,
  { runId, userId }: { readonly runId: string; readonly userId: string },
): Promise<RunCancelRequest> {
  const runs = new RunsRepository(tx);
  const requested = await runs.requestCancel(runId, userId);
  const current = requested ?? (await runs.findById(runId, userId));

  if (
    current === undefined ||
    !isWaitingRunStatus(current.status) ||
    current.cancelRequestedAt === null
  )
    return { requested, current };

  const woke = await runWait.wakeInTransaction(tx, {
    runId: current.id,
    userId,
    generation: current.wakeGeneration,
    cause: 'cancelled',
  });

  if (!woke) return { requested, current };

  const woken = (await runs.findById(runId, userId)) ?? current;

  return { requested: requested && woken, current: woken };
}
