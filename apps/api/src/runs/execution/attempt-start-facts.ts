import { isRecord } from '@workspace/runtime-safety';
import { continueStepOffset } from '../../chats/continue-projection';
import type { RunEvent } from '../../db/schema';
import type { TenantRunner } from '../../db/tenant-db.service';
import { readCompactionStepBudget } from '../compaction/compaction-step-budget';
import { startsFailoverSegment } from '../model-switch';
import type { ExecuteAttemptInput } from '../run-execution.service';
import { RunEventsRepository } from '../runs-repository';

/** What the Run's recorded events say about how this attempt starts. */
export interface AttemptStartFacts {
  readonly startsAfterFailoverDelivery: boolean;
  readonly compactionDisabledAtStart: boolean;
  readonly startsAfterCompaction: boolean;
  readonly undispatchedOwnerDelivery: boolean;
  readonly stepBudgetOffset: number;
  readonly wakeStepOffset: number;
}

/** Reads the delivery, compaction and request events that fix a start. */
export async function loadAttemptStartFacts(
  tenantDb: TenantRunner,
  attempt: ExecuteAttemptInput,
): Promise<AttemptStartFacts> {
  const { input } = attempt;

  const events = await tenantDb.runAs(input.userId, (tx) =>
    new RunEventsRepository(tx).listByRunId(input.runId, input.userId, {
      eventTypes: [
        'run.delivered',
        'run.compaction_disabled',
        'model.requested',
      ],
    }),
  );

  const startsAfterFailoverDelivery = startsFailoverSegment(events);

  const compactionDisabledAtStart = events.some(
    (event) => event.eventType === 'run.compaction_disabled',
  );

  const stepBudgetOffset = readCompactionStepBudget(events);

  const wakeStepOffset =
    attempt.quotaRequest?.stepBudgetUsed === undefined
      ? continueStepOffset(attempt.wakeState)
      : Math.max(0, attempt.quotaRequest.stepBudgetUsed - stepBudgetOffset);

  return {
    startsAfterFailoverDelivery,
    compactionDisabledAtStart,
    ...latestDeliveryFacts(events),
    stepBudgetOffset,
    wakeStepOffset,
  };
}

function latestDeliveryFacts(events: ReadonlyArray<RunEvent>) {
  const payload = events.findLast(
    ({ eventType }) => eventType === 'run.delivered',
  )?.payload;

  const delivery = isRecord(payload) ? payload : undefined;
  const cause = delivery?.['cause'];

  return {
    startsAfterCompaction:
      cause === 'compaction' || delivery?.['checkpointId'] !== undefined,
    undispatchedOwnerDelivery:
      (cause === 'steer' || cause === 'interrupt') &&
      !events.some(({ eventType }) => eventType === 'model.requested'),
  };
}
