import { and, eq } from 'drizzle-orm';

import { chatDeliveries } from '../../db/schema';
import { type Db } from '../../db/tenant-db.service';

import type { MonitorScope } from '../monitor-source';

type Delivery = { readonly runId: string; readonly messageId: string };

export async function assignedBatches(
  tx: Db,
  scope: MonitorScope,
  pointer: Delivery,
): Promise<Array<string>> {
  const rows = await tx
    .select({ id: chatDeliveries.id })
    .from(chatDeliveries)
    .where(
      and(
        inChat(scope),
        eq(chatDeliveries.runId, pointer.runId),
        eq(chatDeliveries.deliveredMessageId, pointer.messageId),
      ),
    );

  return rows.map(({ id }) => id);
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
