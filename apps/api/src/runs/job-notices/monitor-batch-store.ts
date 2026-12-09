import { and, eq } from 'drizzle-orm';

import {
  bashMonitors,
  chatDeliveries,
  type BashMonitor,
} from '../../db/schema';
import { type Db } from '../../db/tenant-db.service';

export type MonitorBatchScope = {
  readonly chatId: string;
  readonly ownerUserId: string;
};

type Delivery = { readonly runId: string; readonly messageId: string };

export async function assignedBatches(
  tx: Db,
  scope: MonitorBatchScope,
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
  scope: MonitorBatchScope,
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
  row: BashMonitor,
  reported: { stdout: number; stderr: number },
  delivery: Delivery,
): Promise<boolean> {
  if (row.batchId === null) return false;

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
        inChat(row),
        eq(chatDeliveries.id, row.batchId),
        eq(chatDeliveries.senderRef, row.id),
        eq(chatDeliveries.state, 'pending'),
      ),
    )
    .returning({ id: chatDeliveries.id });

  if (!delivered) return false;

  await tx
    .update(bashMonitors)
    .set({
      batchId: null,
      eligibleAt: null,
      stdoutReported: reported.stdout,
      stderrReported: reported.stderr,
    })
    .where(
      and(eq(bashMonitors.id, row.id), eq(bashMonitors.batchId, row.batchId)),
    );

  return true;
}

function inChat(scope: MonitorBatchScope) {
  return and(
    eq(chatDeliveries.producer, 'monitor'),
    eq(chatDeliveries.chatId, scope.chatId),
    eq(chatDeliveries.ownerUserId, scope.ownerUserId),
  );
}
