import { and, eq, sql } from 'drizzle-orm';

import { telegramBots } from '../../db/schema';
import type { Db } from '../../db/tenant-db.service';
import { inChannelLane } from './channel-lane';

export type BotState = {
  readonly username: string;
  readonly nextOffset: number | null;
  readonly revision: number;
};

/**
 * Telegram keeps an update for 24 hours. Update ids can restart after a quiet
 * week, so an offset from before a long stop would discard a new update.
 */
const UPDATE_LIFETIME_MS = 24 * 60 * 60 * 1000;

/** Another poller handled an update since this one read the bot row. */
export class SupersededPollError extends Error {}

export function readBot(tx: Db, botId: string): Promise<BotState | undefined> {
  return inChannelLane(tx, async () => {
    const [bot] = await tx
      .select({
        username: telegramBots.username,
        nextOffset: telegramBots.nextOffset,
        offsetStoredAt: telegramBots.offsetStoredAt,
        revision: telegramBots.revision,
      })
      .from(telegramBots)
      .where(eq(telegramBots.id, botId));

    if (bot === undefined) return undefined;

    const { username, nextOffset, offsetStoredAt, revision } = bot;
    const isPending = Number(offsetStoredAt) > Date.now() - UPDATE_LIFETIME_MS;

    return { username, revision, nextOffset: isPending ? nextOffset : null };
  });
}

export function saveBot(tx: Db, botId: string, username: string) {
  return inChannelLane(tx, () =>
    tx
      .insert(telegramBots)
      .values({ id: botId, username })
      .onConflictDoUpdate({ target: telegramBots.id, set: { username } }),
  );
}

/** The poll that carried the offset confirmed it, so no later poll needs it. */
export function clearOffset(tx: Db, botId: string, revision: number) {
  return inChannelLane(tx, () =>
    tx
      .update(telegramBots)
      .set({ nextOffset: null })
      .where(atRevision(botId, revision)),
  );
}

/**
 * Move past one handled update, in the transaction of its effect. A poller
 * that is not the latest rolls that effect back.
 */
export function advance(
  tx: Db,
  botId: string,
  { revision, updateId }: { revision: number; updateId: number },
): Promise<void> {
  return inChannelLane(tx, async () => {
    const moved = await tx
      .update(telegramBots)
      .set({
        nextOffset: updateId + 1,
        offsetStoredAt: new Date(),
        revision: revision + 1,
        failures: 0,
      })
      .where(atRevision(botId, revision))
      .returning({ id: telegramBots.id });

    if (moved.length === 0) throw new SupersededPollError();
  });
}

/** Count one more failure of the next update, and return the count. */
export function countFailure(
  tx: Db,
  botId: string,
  revision: number,
): Promise<number> {
  return inChannelLane(tx, async () => {
    const [bot] = await tx
      .update(telegramBots)
      .set({ failures: sql`${telegramBots.failures} + 1` })
      .where(atRevision(botId, revision))
      .returning({ failures: telegramBots.failures });

    if (bot === undefined) throw new SupersededPollError();

    return bot.failures;
  });
}

function atRevision(botId: string, revision: number) {
  return and(eq(telegramBots.id, botId), eq(telegramBots.revision, revision));
}
