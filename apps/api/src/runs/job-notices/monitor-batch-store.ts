import { and, eq, isNull, or, sql } from 'drizzle-orm';

import { chatDeliveries, messages, runEvents, type Run } from '../../db/schema';
import { type Db } from '../../db/tenant-db.service';

import type { MonitorScope } from '../monitor-source';

type Delivery = { readonly runId: string; readonly messageId: string };

/** A cheap prefilter; the idle starter still checks durable dispatch evidence. */
export function couldBeUndispatchedMonitorWake(run: Run): boolean {
  return (
    run.kind === 'turn' &&
    (run.status === 'failed' || run.status === 'expired') &&
    run.cancelRequestedAt === null &&
    run.turnToolAvailability === null
  );
}

/** An idle wake, or a segment explicitly started only for post-answer progress. */
export async function isMonitorOnlyTrigger(
  tx: Db,
  scope: MonitorScope,
  pointer: Delivery,
): Promise<boolean> {
  const [batch] = await tx
    .select({ id: chatDeliveries.id })
    .from(chatDeliveries)
    .innerJoin(
      messages,
      and(
        eq(messages.id, pointer.messageId),
        eq(messages.chatId, scope.chatId),
        isNull(messages.senderUserId),
      ),
    )
    .leftJoin(
      runEvents,
      and(
        eq(runEvents.runId, pointer.runId),
        eq(runEvents.eventType, 'run.delivered'),
        sql`${runEvents.payload}->>'messageId' = ${pointer.messageId}`,
      ),
    )
    .where(
      and(
        inChat(scope),
        eq(chatDeliveries.runId, pointer.runId),
        eq(chatDeliveries.deliveredMessageId, pointer.messageId),
        or(
          isNull(runEvents.sequence),
          sql`${runEvents.payload}->>'monitorOnly' = 'true'`,
        ),
      ),
    )
    .limit(1);

  return batch !== undefined;
}

export async function assignBatch(
  tx: Db,
  scope: MonitorScope,
  pointer: Delivery & { id: string },
): Promise<void> {
  await tx
    .update(chatDeliveries)
    .set({ runId: pointer.runId, deliveredMessageId: pointer.messageId })
    .where(
      and(
        inChat(scope),
        eq(chatDeliveries.id, pointer.id),
        eq(chatDeliveries.state, 'pending'),
      ),
    );
}

export async function completeBatch(
  tx: Db,
  scope: MonitorScope,
  delivery: Delivery & { id: string; monitorId: string },
): Promise<boolean> {
  const [delivered] = await tx
    .update(chatDeliveries)
    .set({
      state: 'delivered',
      runId: delivery.runId,
      deliveredMessageId: delivery.messageId,
      updatedAt: new Date(),
    })
    .where(
      and(
        inChat(scope),
        eq(chatDeliveries.id, delivery.id),
        eq(chatDeliveries.senderRef, delivery.monitorId),
        eq(chatDeliveries.state, 'pending'),
      ),
    )
    .returning({ id: chatDeliveries.id });

  return delivered !== undefined;
}

function inChat(scope: MonitorScope) {
  return and(
    eq(chatDeliveries.producer, 'monitor'),
    eq(chatDeliveries.chatId, scope.chatId),
    eq(chatDeliveries.ownerUserId, scope.ownerUserId),
  );
}
