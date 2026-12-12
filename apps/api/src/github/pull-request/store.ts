import { randomUUID } from 'node:crypto';

import { and, desc, eq, inArray, lt, sql } from 'drizzle-orm';
import { z } from 'zod';

import {
  chatDeliveries,
  githubPullRequestLeases as leases,
  githubPullRequestMonitors as details,
  githubPullRequestObservations as observations,
  messages,
  monitors,
  type Monitor,
} from '../../db/schema';
import { carrierOnlyHostMessagePredicate } from '../../chats/message-eligibility';
import type { Db } from '../../db/tenant-db.service';
import type { MonitorScope } from '../../runs/monitor-source';
import {
  MAX_MONITORS_PER_CHAT,
  MonitorStore,
  type MonitorEndSink,
} from '../../runs/monitor-store';
import {
  changeSchema,
  headCiSchema,
  type Change,
  type HeadCiState,
} from './classify';
import { snapshotSchema, type PullRequestSnapshot } from './snapshot';

export const SOURCE_KIND = 'github_pull_request';

export type AccessChange = 'lost' | 'restored';

const accessCarrierSchema = z.tuple([
  z.object({
    data: z.object({
      producer: z.literal('monitor'),
      payload: z.object({
        id: z.string(),
        access: z.enum(['lost', 'restored']),
      }),
    }),
  }),
]);

export const DEFAULT_MONITOR_SECONDS = 86_400;
export const MAX_MONITOR_SECONDS = 604_800;

/** How long a new batch waits for more changes before it is eligible. */
const BATCH_MS = 5000;

/**
 * The end of a batch's collection window. A window that would reach the
 * expiry ends at once, because a batch is never delivered at or after its
 * monitor's expiry.
 */
function batchEligibleAt(now: Date, expiresAt: Date): Date {
  const windowEnd = now.getTime() + BATCH_MS;

  return windowEnd < expiresAt.getTime() ? new Date(windowEnd) : now;
}

const memorySchema = z.object({
  seen: z.array(z.string()),
  ci: z.record(z.string(), headCiSchema),
  pending: z.array(changeSchema),
});

export type GithubMonitor = Monitor & {
  readonly prNodeId: string;
  readonly credentialKey: string;
  readonly baselineAt: Date;
  readonly disclosed: PullRequestSnapshot;
  readonly seen: ReadonlyArray<string>;
  readonly ci: Readonly<Record<string, HeadCiState>>;
  /** The changes of the pending batch, in the order they were classified. */
  readonly pending: ReadonlyArray<Change>;
  readonly accessLostAt: Date | null;
  readonly gapReason: string | null;
  readonly gapStart: Date | null;
  readonly gapEnd: Date | null;
};

type ArmInput = {
  readonly scope: MonitorScope;
  readonly credentialKey: string;
  readonly snapshot: PullRequestSnapshot;
  readonly nodeId: string;
  readonly seconds: number;
  /** When the baseline read started: later activity is new. */
  readonly readAt: Date;
  readonly ci: Readonly<Record<string, HeadCiState>>;
};

export type ArmResult =
  | { readonly state: 'armed'; readonly monitor: GithubMonitor }
  | { readonly state: 'limit' | 'not_found' };

const SYSTEM_ON = sql`select set_config('app.github_system', '1', true)`;
const SYSTEM_OFF = sql`select set_config('app.github_system', '', true)`;

/**
 * Runs `operation` with the GitHub system lane open, so the two shared tables
 * answer, and closes it again. Only this module opens the lane, and never
 * around a query that reads tenant rows.
 */
export async function inSystemLane<T>(
  tx: Db,
  operation: () => Promise<T>,
): Promise<T> {
  await tx.execute(SYSTEM_ON);

  try {
    return await operation();
  } finally {
    await tx.execute(SYSTEM_OFF);
  }
}

/**
 * Writes the observation only when it is newer than the stored one (D4). The
 * caller holds the system lane open.
 */
export async function writeObservation(
  tx: Db,
  value: typeof observations.$inferInsert,
): Promise<void> {
  await tx
    .insert(observations)
    .values(value)
    .onConflictDoUpdate({
      target: [observations.credentialKey, observations.prNodeId],
      set: {
        url: value.url,
        snapshot: value.snapshot,
        observedAt: value.observedAt,
        nextPollAt: value.nextPollAt,
        failureReason: value.failureReason ?? null,
        failureSince: value.failureSince ?? null,
      },
      setWhere: lt(observations.observedAt, value.observedAt),
    });
}

/**
 * The end sink of every GitHub store: each ended monitor's lease goes in the
 * transaction that ends it, so the poller stops reading a pull request no
 * monitor watches.
 */
export const endGithubMonitors: MonitorEndSink = (tx, ended) =>
  inSystemLane(tx, async () => {
    await tx.delete(leases).where(
      inArray(
        leases.monitorId,
        ended.map(({ id }) => id),
      ),
    );
  });

/** The lifecycle and detail rows of GitHub pull request monitors. */
export class GithubMonitorStore {
  private readonly common: MonitorStore;

  constructor(private readonly tx: Db) {
    this.common = new MonitorStore(tx, endGithubMonitors, SOURCE_KIND);
  }

  async arm(input: ArmInput): Promise<ArmResult> {
    const { scope } = input;
    const now = await this.common.lockChat(scope);

    if (now === undefined) return { state: 'not_found' };
    await this.common.expire(scope, now);

    // The cap counts every source's monitors.
    const active = await new MonitorStore(this.tx, endGithubMonitors).live(
      scope,
      now,
    );

    const duplicate = active.find(
      (row) => row.sourceKind === SOURCE_KIND && row.sourceKey === input.nodeId,
    );

    if (duplicate !== undefined) {
      const [monitor] = await this.byIds([duplicate.id]);

      return monitor === undefined
        ? { state: 'not_found' }
        : { state: 'armed', monitor };
    }

    if (active.length >= MAX_MONITORS_PER_CHAT) return { state: 'limit' };

    return { state: 'armed', monitor: await this.insert(input, now) };
  }

  private async insert(input: ArmInput, now: Date): Promise<GithubMonitor> {
    const { scope, snapshot } = input;
    const expiresAt = new Date(now.getTime() + input.seconds * 1000);

    const [row] = await this.tx
      .insert(monitors)
      .values({
        chatId: scope.chatId,
        ownerUserId: scope.ownerUserId,
        sourceKind: SOURCE_KIND,
        source: snapshot.url,
        sourceKey: input.nodeId,
        state: 'active',
        expiresAt,
        observedAt: now,
      })
      .returning({ id: monitors.id });

    await this.tx.insert(details).values({
      monitorId: row.id,
      ownerUserId: scope.ownerUserId,
      chatId: scope.chatId,
      prNodeId: input.nodeId,
      credentialKey: input.credentialKey,
      baselineAt: input.readAt,
      disclosed: snapshot,
      ci: input.ci,
    });

    await this.lease(input, { monitorId: row.id, expiresAt, now });

    const [monitor] = await this.byIds([row.id]);

    return monitor;
  }

  /**
   * Leases the pull request and stores its baseline as the first observation.
   * An existing observation is shared with other monitors and may hold items
   * they have not disclosed yet, so arming keeps an open one and keeps the
   * items of a merged or closed one. A closed observation takes the open
   * baseline, so a reopened pull request is polled again. The baseline's
   * activity coverage starts when its read started, so the first poll reads
   * activity posted while the monitor armed.
   */
  private async lease(
    input: ArmInput,
    {
      monitorId,
      expiresAt,
      now,
    }: { monitorId: string; expiresAt: Date; now: Date },
  ): Promise<void> {
    const { credentialKey, nodeId, snapshot } = input;

    await inSystemLane(this.tx, async () => {
      await this.tx
        .insert(leases)
        .values({ monitorId, credentialKey, prNodeId: nodeId, expiresAt });

      await this.tx
        .insert(observations)
        .values({
          credentialKey,
          prNodeId: nodeId,
          url: snapshot.url,
          snapshot,
          observedAt: input.readAt,
          nextPollAt: now,
        })
        .onConflictDoUpdate({
          target: [observations.credentialKey, observations.prNodeId],
          set: {
            url: snapshot.url,
            snapshot: sql`jsonb_set(excluded.snapshot, '{items}', ${observations.snapshot} -> 'items')`,
            observedAt: input.readAt,
            nextPollAt: now,
          },
          setWhere: sql`${observations.snapshot}->>'state' <> 'OPEN'`,
        });
    });
  }

  /** The monitors with these ids, in the order given. */
  async byIds(ids: ReadonlyArray<string>): Promise<Array<GithubMonitor>> {
    if (!ids.length) return [];

    const rows = await this.tx
      .select({ common: monitors, detail: details })
      .from(monitors)
      .innerJoin(details, eq(details.monitorId, monitors.id))
      .where(inArray(monitors.id, [...ids]));

    const found = new Map(
      rows.map(({ common, detail }) => [
        common.id,
        {
          ...common,
          prNodeId: detail.prNodeId,
          credentialKey: detail.credentialKey,
          baselineAt: detail.baselineAt,
          disclosed: snapshotSchema.parse(detail.disclosed),
          ...memorySchema.parse({
            seen: detail.seenItemIds,
            ci: detail.ci,
            pending: detail.pending,
          }),
          accessLostAt: detail.accessLostAt,
          gapReason: detail.gapReason,
          gapStart: detail.gapStart,
          gapEnd: detail.gapEnd,
        },
      ]),
    );

    return ids.flatMap((id) => found.get(id) ?? []);
  }

  async stop(
    scope: MonitorScope & { readonly id: string },
    state: 'stopped' | 'denied',
  ): Promise<boolean> {
    return this.common.stop(scope, state);
  }

  /** Locks the Chat, expires its due monitors, and ends their leases. */
  async expireDue(scope: MonitorScope): Promise<boolean> {
    const now = await this.common.lockChat(scope);

    if (now !== undefined) await this.common.expire(scope, now);

    return now !== undefined;
  }

  /** The access change of the newest access carrier this monitor stored in its Chat. */
  async lastAccess(monitor: GithubMonitor): Promise<AccessChange | undefined> {
    const rows = await this.tx
      .select({ parts: messages.parts })
      .from(messages)
      .where(
        and(
          eq(messages.chatId, monitor.chatId),
          carrierOnlyHostMessagePredicate('messages'),
          sql`${messages.parts} -> 0 -> 'data' -> 'payload' ->> 'id' = ${monitor.id}`,
        ),
      )
      .orderBy(desc(messages.seq))
      .limit(1);

    const carrier = accessCarrierSchema.safeParse(rows[0]?.parts);

    return carrier.success ? carrier.data[0].data.payload.access : undefined;
  }

  /** The shared observation of a monitor's pull request, read in the system lane. */
  async observation(monitor: GithubMonitor) {
    const [row] = await inSystemLane(this.tx, () =>
      this.tx
        .select()
        .from(observations)
        .where(
          and(
            eq(observations.credentialKey, monitor.credentialKey),
            eq(observations.prNodeId, monitor.prNodeId),
          ),
        ),
    );

    return row === undefined
      ? undefined
      : { ...row, snapshot: snapshotSchema.parse(row.snapshot) };
  }

  /**
   * Stores one compared observation. Returns the new batch id when the
   * changes opened a batch, so the caller stores its delivery and wake.
   */
  async record(
    monitor: GithubMonitor,
    update: {
      readonly common: Partial<typeof monitors.$inferInsert>;
      readonly detail: Partial<typeof details.$inferInsert>;
      readonly wakes: boolean;
      readonly now: Date;
    },
  ): Promise<{ batchId: string; eligibleAt: Date } | undefined> {
    const batchId =
      update.wakes && monitor.batchId === null ? randomUUID() : undefined;

    const eligibleAt = batchEligibleAt(update.now, monitor.expiresAt);

    await this.tx
      .update(monitors)
      .set(
        batchId === undefined
          ? update.common
          : { ...update.common, batchId, eligibleAt },
      )
      .where(eq(monitors.id, monitor.id));

    if (Object.keys(update.detail).length > 0)
      await this.tx
        .update(details)
        .set(update.detail)
        .where(eq(details.monitorId, monitor.id));

    if (batchId === undefined) return undefined;

    await this.tx.insert(chatDeliveries).values({
      id: batchId,
      chatId: monitor.chatId,
      ownerUserId: monitor.ownerUserId,
      producer: 'monitor',
      senderRef: monitor.id,
      mode: 'notice',
      parts: [],
      settings: null,
    });

    return { batchId, eligibleAt };
  }

  /** A merged or closed pull request settles its monitor and ends its lease. */
  async settle(monitor: GithubMonitor): Promise<void> {
    await this.tx
      .update(monitors)
      .set({ state: 'settled', observeAt: null })
      .where(eq(monitors.id, monitor.id));
    await this.common.end([monitor]);
  }

  /** Clears the delivered batch of a monitor. */
  async advance(monitorId: string): Promise<void> {
    await this.tx
      .update(monitors)
      .set({ batchId: null, eligibleAt: null })
      .where(eq(monitors.id, monitorId));
    await this.clearPending(monitorId);
  }

  /** Access returned and its restored item is stored. */
  async clearAccessLost(monitorId: string): Promise<void> {
    await this.tx
      .update(details)
      .set({ accessLostAt: null })
      .where(eq(details.monitorId, monitorId));
  }

  /** A withdrawn batch is never reported, so its changes are dropped. */
  async clearPending(monitorId: string): Promise<void> {
    await this.tx
      .update(details)
      .set({ pending: [] })
      .where(eq(details.monitorId, monitorId));
  }
}
