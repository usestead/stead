/**
 * QueuePauseRepository — the stored queue pause of a Chat (run-steering). While
 * it is set, no pending `owner` item of the Chat starts a Run. Every caller
 * holds the Chat row lock, so an admission cannot add or start an item between
 * its decision and this write.
 */

import { and, eq, exists, isNotNull, isNull } from 'drizzle-orm';

import { chatDeliveries, chats } from '../db/schema';
import { type Db } from '../db/tenant-db.service';

export class QueuePauseRepository {
  constructor(private readonly db: Db) {}

  /**
   * Pause the queue of a Chat whose Run ended and started none of the pending
   * `owner` items. A Chat without such an item has no queue to pause, and a
   * queue that is already paused keeps its time.
   */
  async pause(chatId: string, ownerUserId: string): Promise<void> {
    await this.db
      .update(chats)
      .set({ queuePausedAt: new Date() })
      .where(
        and(
          eq(chats.id, chatId),
          eq(chats.ownerUserId, ownerUserId),
          isNull(chats.queuePausedAt),
          exists(
            this.db
              .select({ id: chatDeliveries.id })
              .from(chatDeliveries)
              .where(
                and(
                  eq(chatDeliveries.chatId, chatId),
                  eq(chatDeliveries.ownerUserId, ownerUserId),
                  eq(chatDeliveries.state, 'pending'),
                  eq(chatDeliveries.producer, 'owner'),
                ),
              ),
          ),
        ),
      );
  }

  /**
   * Clear the pause for an accepted act of the owner: a send, a follow-up Run,
   * `/compact`, or a mode change of a pending item. Call it after the act's
   * single-flight claim, because expiring a stuck Run there pauses the queue.
   */
  async clear(chatId: string, ownerUserId: string): Promise<void> {
    await this.db
      .update(chats)
      .set({ queuePausedAt: null })
      .where(
        and(
          eq(chats.id, chatId),
          eq(chats.ownerUserId, ownerUserId),
          isNotNull(chats.queuePausedAt),
        ),
      );
  }
}
