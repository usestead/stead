import { and, asc, eq, gt, lte } from 'drizzle-orm';

import { monitorWakes } from '../../db/schema';
import { type Db } from '../../db/tenant-db.service';

const MINUTE = 60_000;
const WINDOW = 30 * MINUTE;
const MAX_IN_WINDOW = 10;

type Scope = { readonly chatId: string; readonly ownerUserId: string };

/** Read or debit only while holding the Chat lock. */
export async function nextMonitorWakeAt(
  tx: Db,
  scope: Scope,
  now: Date,
): Promise<Date> {
  const cutoff = new Date(now.getTime() - WINDOW);

  const rows = await tx
    .select({ usedAt: monitorWakes.usedAt })
    .from(monitorWakes)
    .where(and(inChat(scope), gt(monitorWakes.usedAt, cutoff)))
    .orderBy(asc(monitorWakes.usedAt));

  const oldest = rows.at(-MAX_IN_WINDOW);
  const last = rows.at(-1);

  return new Date(
    Math.max(
      now.getTime(),
      oldest === undefined ? 0 : oldest.usedAt.getTime() + WINDOW,
      last === undefined ? 0 : last.usedAt.getTime() + MINUTE,
    ),
  );
}

export async function debitMonitorWake(
  tx: Db,
  scope: Scope,
  now: Date,
): Promise<void> {
  await tx
    .delete(monitorWakes)
    .where(
      and(
        inChat(scope),
        lte(monitorWakes.usedAt, new Date(now.getTime() - WINDOW)),
      ),
    );
  await tx.insert(monitorWakes).values({
    chatId: scope.chatId,
    ownerUserId: scope.ownerUserId,
    usedAt: now,
  });
}

function inChat(scope: Scope) {
  return and(
    eq(monitorWakes.chatId, scope.chatId),
    eq(monitorWakes.ownerUserId, scope.ownerUserId),
  );
}
