import { sql } from 'drizzle-orm';

import type { Db } from '../../db/tenant-db.service';

/**
 * Run one operation of the channel itself: the bot row, and the lookup of an
 * owner from a Telegram account or a link code. While it is open, a policy
 * also admits those rows of every owner, so it holds no owner query, and in
 * the transaction of an owner it is the last operation (telegram-channel D4).
 */
export async function inChannelLane<T>(
  tx: Db,
  operation: () => Promise<T>,
): Promise<T> {
  await tx.execute(
    sql`select set_config('app.channel_ingress', 'telegram', true)`,
  );

  const result = await operation();

  // A failed operation rolls back, which ends the setting too. A statement here
  // would only replace its error with that of the aborted transaction.
  await tx.execute(sql`select set_config('app.channel_ingress', '', true)`);

  return result;
}
