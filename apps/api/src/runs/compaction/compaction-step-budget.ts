import { z } from 'zod';

const deliveryCauseSchema = z.object({ cause: z.string() });

const deliveryBudgetSchema = z.object({
  stepBudgetUsed: z.number().int().nonnegative().optional(),
});

/** Compaction and monitor continuations carry the budget; steering resets it. */
export function readCompactionStepBudget(
  events: ReadonlyArray<{ eventType: string; payload: unknown }>,
): number {
  const delivery = events.findLast(
    (event) => event.eventType === 'run.delivered',
  );

  if (delivery === undefined) return 0;

  const cause = deliveryCauseSchema.safeParse(delivery.payload);

  if (!cause.success) return Number.MAX_SAFE_INTEGER;

  const { cause: kind } = cause.data;

  if (kind !== 'compaction' && kind !== 'notice') return 0;

  const parsed = deliveryBudgetSchema.safeParse(delivery.payload);

  if (!parsed.success) return Number.MAX_SAFE_INTEGER;

  return (
    parsed.data.stepBudgetUsed ??
    (kind === 'notice' ? 0 : Number.MAX_SAFE_INTEGER)
  );
}

export function boundaryStepBudgetUsed(input: {
  stepBudgetOffset: number;
  stepBase: number;
  stepsStarted: number;
  wakeStepOffset: number;
}): number {
  return (
    input.stepBudgetOffset +
    input.stepBase +
    input.stepsStarted +
    input.wakeStepOffset
  );
}
