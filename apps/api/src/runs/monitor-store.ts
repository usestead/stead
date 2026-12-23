import {
  and,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  lte,
  sql,
  type SQL,
} from 'drizzle-orm';

import { ChatsRepository } from '../chats/chats-repository';
import {
  chatDeliveries,
  monitors,
  type Monitor,
  type MonitorSourceKind,
} from '../db/schema';
import { type Db } from '../db/tenant-db.service';
import type { MonitorBatchSelection, MonitorScope } from './monitor-source';

export const MAX_MONITORS_PER_CHAT = 8;
export const LIVE_MONITOR_STATES = ['starting', 'active', 'stale'] as const;
const DELIVERABLE = ['active', 'stale', 'settled'] as const;

/** Every state a monitor can still leave; an ended monitor never returns. */
const RETIRABLE = [...LIVE_MONITOR_STATES, 'settled'] as const;

export type EndedMonitor = Pick<Monitor, 'id' | 'sourceKind' | 'chatId'>;

type MonitorKey = MonitorScope & { readonly id: string };

/** Runs inside the transaction that ended the monitors, once per transition. */
export type MonitorEndSink = (
  tx: Db,
  ended: ReadonlyArray<EndedMonitor>,
) => Promise<void>;

/**
 * The lifecycle operations every source shares, over `monitors`. Pass a kind to
 * leave other sources' rows alone. Every retired monitor reaches `onEnded` in
 * the same transaction, so no caller can forget to release a source's state.
 */
export class MonitorStore {
  constructor(
    private readonly tx: Db,
    private readonly onEnded: MonitorEndSink,
    private readonly kind?: MonitorSourceKind,
  ) {}

  /** Reports monitors that ended without being retired, such as by settling. */
  async end(ended: ReadonlyArray<EndedMonitor>): Promise<void> {
    if (ended.length) await this.onEnded(this.tx, ended);
  }

  async lockChat(scope: MonitorScope): Promise<Date | undefined> {
    const chat = await new ChatsRepository(this.tx).lock(
      scope.chatId,
      scope.ownerUserId,
    );

    if (chat === undefined) return undefined;

    if (chat.archivedAt !== null) {
      await this.archive(scope);

      return undefined;
    }

    // A transaction may have waited for the Chat lock past the deadline.
    const [clock] = await this.tx.execute<{ now: Date }>(
      sql`select clock_timestamp() as now`,
      'objects',
    );

    return new Date(clock.now);
  }

  async expireDue(scope: MonitorScope): Promise<void> {
    const now = await this.lockChat(scope);

    if (now !== undefined) await this.expire(scope, now);
  }

  async expire(scope: MonitorScope, now: Date): Promise<void> {
    await this.retire(scope, 'expired', lte(monitors.expiresAt, now));
  }

  async stop(key: MonitorKey, state: 'stopped' | 'denied'): Promise<boolean> {
    const now = await this.lockChat(key);

    if (now === undefined) return false;
    await this.expire(key, now);

    return this.retire(key, state, eq(monitors.id, key.id));
  }

  /** The caller already owns the Chat row lock in the archive transaction. */
  async archive(scope: MonitorScope): Promise<void> {
    await this.retire(scope, 'stopped');
  }

  /** Clears the batch when it still names `batchId`. */
  async withdraw(
    key: MonitorKey,
    batchId: string,
  ): Promise<Monitor | undefined> {
    const now = await this.lockChat(key);

    if (now === undefined) return undefined;
    await this.expire(key, now);

    const [withdrawn] = await this.tx
      .update(monitors)
      .set({ batchId: null, eligibleAt: null })
      .where(and(this.keyed(key), eq(monitors.batchId, batchId)))
      .returning();

    return withdrawn;
  }

  /** The latest monitor of each watched source in the Chat. */
  list(scope: MonitorScope): Promise<Array<Monitor>> {
    return this.tx
      .selectDistinctOn([monitors.sourceKind, monitors.sourceKey])
      .from(monitors)
      .where(this.inChat(scope))
      .orderBy(
        monitors.sourceKind,
        monitors.sourceKey,
        desc(monitors.createdAt),
        desc(monitors.id),
      );
  }

  /**
   * Whether the Chat holds a monitor that can deliver or still has to end. A
   * monitor past its deadline counts until `expire` retires it.
   */
  async hasRetirable(scope: MonitorScope): Promise<boolean> {
    const [row] = await this.tx
      .select({ id: monitors.id })
      .from(monitors)
      .where(and(this.inChat(scope), inArray(monitors.state, RETIRABLE)))
      .limit(1);

    return row !== undefined;
  }

  /** Use only under the Chat lock. Expired monitors do not count. */
  live(scope: MonitorScope, now: Date): Promise<Array<Monitor>> {
    return this.tx
      .select()
      .from(monitors)
      .where(
        and(
          this.inChat(scope),
          inArray(monitors.state, LIVE_MONITOR_STATES),
          gt(monitors.expiresAt, now),
        ),
      )
      .limit(MAX_MONITORS_PER_CHAT);
  }

  /** Use only under the Chat lock and after checking current standing policy. */
  eligible(
    scope: MonitorScope,
    now: Date,
    selection?: MonitorBatchSelection,
  ): Promise<Array<Monitor>> {
    return this.tx
      .select()
      .from(monitors)
      .where(
        and(
          this.inChat(scope),
          selection?.monitorId === undefined
            ? undefined
            : eq(monitors.id, selection.monitorId),
          inArray(monitors.state, DELIVERABLE),
          gt(monitors.expiresAt, now),
          selection?.includeUnready
            ? isNotNull(monitors.eligibleAt)
            : lte(monitors.eligibleAt, now),
        ),
      )
      .orderBy(monitors.eligibleAt, monitors.id);
  }

  async retire(
    scope: MonitorScope,
    state: 'stopped' | 'denied' | 'expired',
    match?: SQL,
  ): Promise<boolean> {
    const stopped = await this.tx
      .update(monitors)
      .set({ state, observeAt: null, batchId: null, eligibleAt: null })
      .where(and(this.inChat(scope), inArray(monitors.state, RETIRABLE), match))
      .returning({
        id: monitors.id,
        sourceKind: monitors.sourceKind,
        chatId: monitors.chatId,
      });

    if (!stopped.length) return false;

    await this.end(stopped);

    await this.tx
      .update(chatDeliveries)
      .set({ state: 'withdrawn', updatedAt: new Date() })
      .where(
        and(
          eq(chatDeliveries.chatId, scope.chatId),
          eq(chatDeliveries.ownerUserId, scope.ownerUserId),
          eq(chatDeliveries.producer, 'monitor'),
          eq(chatDeliveries.state, 'pending'),
          inArray(
            chatDeliveries.senderRef,
            stopped.map(({ id }) => id),
          ),
        ),
      );

    return true;
  }

  private inChat(scope: MonitorScope) {
    return and(
      eq(monitors.chatId, scope.chatId),
      eq(monitors.ownerUserId, scope.ownerUserId),
      this.kind === undefined ? undefined : eq(monitors.sourceKind, this.kind),
    );
  }

  private keyed(key: MonitorKey) {
    return and(this.inChat(key), eq(monitors.id, key.id));
  }
}
