/**
 * WriteChainsRepository — the count of Chat-to-Chat messages per write chain
 * (chat-messaging). The table's forced RLS policy scopes every statement to
 * the transaction's owner; a charge of another owner's chain is refused by the
 * datastore with an error, never counted.
 */

import { randomUUID } from 'node:crypto';

import { and, eq, lt, notExists, sql } from 'drizzle-orm';

import { chatDeliveries, chatJobs, runs, writeChains } from '../db/schema';
import { type Db } from '../db/tenant-db.service';

export class WriteChainsRepository {
  constructor(private readonly db: Db) {}

  /**
   * Add one message to the chain and return its new count, or undefined when
   * the count is not below `limit`. One statement, so concurrent charges of a
   * chain serialize on its row, also when both are its first. A `null` limit
   * refuses nothing.
   */
  async charge(
    chainId: string,
    ownerUserId: string,
    limit: number | null,
  ): Promise<number | undefined> {
    const [charged] = await this.db
      .insert(writeChains)
      .values({ id: chainId, ownerUserId, count: 1 })
      .onConflictDoUpdate({
        target: writeChains.id,
        set: { count: sql`${writeChains.count} + 1` },
        ...(limit !== null && { setWhere: lt(writeChains.count, limit) }),
      })
      .returning({ count: writeChains.count });

    return charged?.count;
  }

  /** The messages of the chain. Exact after a charge, which locks the row. */
  async count(chainId: string, ownerUserId: string): Promise<number> {
    const [row] = await this.db
      .select({ count: writeChains.count })
      .from(writeChains)
      .where(
        and(
          eq(writeChains.id, chainId),
          eq(writeChains.ownerUserId, ownerUserId),
        ),
      );

    return row?.count ?? 0;
  }

  /** Move a Run to a new chain, because an action of the owner reached it. */
  async startNewChain(runId: string, ownerUserId: string): Promise<void> {
    await this.db
      .update(runs)
      .set({ writeChainId: randomUUID() })
      .where(and(eq(runs.id, runId), eq(runs.userId, ownerUserId)));
  }

  /** The chain that the Run which started a background job is on now. */
  async findByJob(
    jobId: string,
    ownerUserId: string,
  ): Promise<string | undefined> {
    const [row] = await this.db
      .select({ writeChainId: runs.writeChainId })
      .from(chatJobs)
      .innerJoin(
        runs,
        and(eq(runs.id, chatJobs.runId), eq(runs.chatId, chatJobs.chatId)),
      )
      .where(
        and(
          eq(chatJobs.id, jobId),
          eq(chatJobs.ownerUserId, ownerUserId),
          eq(runs.userId, ownerUserId),
        ),
      );

    return row?.writeChainId;
  }

  /**
   * Remove the owner's chains that no Run and no item holds any more. Call it
   * after the delete of a Chat, as a statement of its own, so that it reads
   * the rows a concurrent write committed. A Run that can still charge a chain
   * holds its id, so this never removes a count that a charge can reach.
   */
  async deleteUnheld(ownerUserId: string): Promise<void> {
    await this.db
      .delete(writeChains)
      .where(
        and(
          eq(writeChains.ownerUserId, ownerUserId),
          notExists(
            this.db
              .select({ id: runs.id })
              .from(runs)
              .where(eq(runs.writeChainId, writeChains.id)),
          ),
          notExists(
            this.db
              .select({ id: chatDeliveries.id })
              .from(chatDeliveries)
              .where(eq(chatDeliveries.writeChainId, writeChains.id)),
          ),
        ),
      );
  }
}
