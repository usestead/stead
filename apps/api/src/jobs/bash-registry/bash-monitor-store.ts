import { randomUUID } from 'node:crypto';
import {
  and,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  lte,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';

import { ChatsRepository } from '../../chats/chats-repository';
import {
  bashMonitors,
  chatDeliveries,
  type BashMonitor,
  type ChatJob,
} from '../../db/schema';
import { type Db } from '../../db/tenant-db.service';
import type { MonitorBatchSelection } from '../../runs/monitor-source';
import { ChatJobsRepository } from '../chat-jobs.repository';

export const DEFAULT_MONITOR_SECONDS = 1800;
export const MAX_MONITOR_SECONDS = 7200;
const MAX_MONITORS_PER_CHAT = 8;
const OBSERVE_INTERVAL_MS = 2000;
const STALE_INTERVAL_MS = 10_000;
const BATCH_MS = 5000;
const LIVE = ['starting', 'active', 'stale'] as const;
const OBSERVABLE = ['active', 'stale'] as const;
const DELIVERABLE = ['active', 'stale', 'settled'] as const;

type Scope = Pick<ChatJob, 'chatId' | 'ownerUserId'>;

type MonitorKey = Scope & { readonly id: string };

export type BashMonitorPosition = {
  readonly stdout: number;
  readonly stderr: number;
  readonly stdoutTruncated: boolean;
  readonly stderrTruncated: boolean;
};

type AttachBaseline = BashMonitorPosition & {
  readonly daemonInstanceId: string;
  readonly daemonJobId: string;
  readonly previousId: string | null;
};

type ArmResult =
  | { readonly state: 'armed'; readonly monitor: BashMonitor }
  | {
      readonly state: 'not_found' | 'job_settled' | 'limit' | 'source_changed';
    };

type Preflight =
  | ArmResult
  | { readonly state: 'sample'; readonly previousId: string | null };

/**
 * Owns transitions over persisted positions. Daemon I/O stays outside the Chat
 * lock. A commit rechecks the source and fences on the original monitor and due
 * observation, so delayed I/O cannot revive it or overwrite a newer sample.
 */
export class BashMonitorStore {
  constructor(private readonly tx: Db) {}

  /** A watched launch calls this in the transaction that creates its job. */
  reserve(job: ChatJob): Promise<ArmResult> {
    return this.arm(job, DEFAULT_MONITOR_SECONDS);
  }

  attach(
    job: ChatJob,
    baseline: AttachBaseline,
    seconds: number,
    signal?: AbortSignal,
  ): Promise<ArmResult> {
    return this.arm(job, seconds, baseline, signal);
  }

  async prepareAttach(job: ChatJob): Promise<Preflight> {
    const now = await this.lockChat(job);

    if (now === undefined) return { state: 'not_found' };
    await this.expire(job, now);

    const latest = await this.latestForJob(job);

    if (latest !== undefined && isLive(latest))
      return { state: 'armed', monitor: latest };

    return { state: 'sample', previousId: latest?.id ?? null };
  }

  private async latestForJob(job: ChatJob): Promise<BashMonitor | undefined> {
    const [row] = await this.tx
      .select()
      .from(bashMonitors)
      .where(and(inChat(job), eq(bashMonitors.jobId, job.id)))
      .orderBy(desc(bashMonitors.createdAt), desc(bashMonitors.id))
      .limit(1);

    return row;
  }

  async find(key: MonitorKey): Promise<BashMonitor | undefined> {
    const [row] = await this.tx
      .select()
      .from(bashMonitors)
      .where(monitored(key));

    return row;
  }

  async reconcilableForJob(job: ChatJob): Promise<BashMonitor | undefined> {
    const [row] = await this.tx
      .select()
      .from(bashMonitors)
      .where(
        and(
          inChat(job),
          eq(bashMonitors.jobId, job.id),
          or(
            eq(bashMonitors.state, 'starting'),
            and(
              inArray(bashMonitors.state, OBSERVABLE),
              gt(bashMonitors.expiresAt, sql`now()`),
              lte(bashMonitors.observeAt, sql`now() - interval '30 seconds'`),
            ),
          ),
        ),
      );

    return row;
  }

  async settleSource(job: ChatJob): Promise<void> {
    const now = await this.lockChat(job);

    if (now === undefined) return;
    await this.expire(job, now);

    await this.tx
      .update(bashMonitors)
      .set({ state: 'settled', observeAt: null })
      .where(
        and(
          inChat(job),
          eq(bashMonitors.jobId, job.id),
          inArray(bashMonitors.state, LIVE),
        ),
      );
  }

  async confirmLaunch(
    job: ChatJob,
    monitorId: string,
  ): Promise<BashMonitor | undefined> {
    const now = await this.lockChat(job);

    if (now === undefined) return undefined;
    await this.expire(job, now);

    const bound = await new ChatJobsRepository(this.tx).findById(
      job.chatId,
      job.ownerUserId,
      job.id,
    );

    if (
      bound?.state !== 'running' ||
      bound.daemonInstanceId !== job.daemonInstanceId ||
      bound.daemonJobId !== job.daemonJobId
    )
      return undefined;

    const [row] = await this.tx
      .update(bashMonitors)
      .set({ state: 'active', observeAt: now, observedAt: now })
      .where(
        and(
          monitored({ ...job, id: monitorId }),
          eq(bashMonitors.jobId, job.id),
          eq(bashMonitors.state, 'starting'),
        ),
      )
      .returning();

    return row;
  }

  async record(
    sampled: BashMonitor,
    sample: BashMonitorPosition | 'settled' | undefined,
  ): Promise<{ row: BashMonitor; createdBatch: boolean } | undefined> {
    const now = await this.lockChat(sampled);

    if (now === undefined) return undefined;
    await this.expire(sampled, now);

    const row = await this.find(sampled);

    if (row === undefined || !sameObservation(row, sampled, now))
      return undefined;

    const job = await new ChatJobsRepository(this.tx).findById(
      row.chatId,
      row.ownerUserId,
      row.jobId,
    );

    const next =
      job?.state !== 'running' || sample === 'settled'
        ? { state: 'settled' as const, observeAt: null }
        : nextObservation(row, sample, now);

    const [updated] = await this.tx
      .update(bashMonitors)
      .set(next)
      .where(monitored(row))
      .returning();

    return (
      updated && {
        row: updated,
        createdBatch: row.batchId === null && updated.batchId !== null,
      }
    );
  }

  async stop(key: MonitorKey, state: 'stopped' | 'denied'): Promise<boolean> {
    const now = await this.lockChat(key);

    if (now === undefined) return false;
    await this.expire(key, now);

    return this.retire(key, state, eq(bashMonitors.id, key.id));
  }

  /** The caller already owns the Chat row lock in the archive transaction. */
  async archive(scope: Scope): Promise<void> {
    await this.retire(scope, 'stopped');
  }

  list(scope: Scope): Promise<Array<BashMonitor>> {
    return this.tx
      .selectDistinctOn([bashMonitors.jobId])
      .from(bashMonitors)
      .where(inChat(scope))
      .orderBy(
        bashMonitors.jobId,
        desc(bashMonitors.createdAt),
        desc(bashMonitors.id),
      );
  }

  /** New observations can extend a prepared batch, but cannot undo its prefix. */
  async advanceBatch(
    row: BashMonitor,
    reported: { stdout: number; stderr: number },
  ): Promise<BashMonitor | undefined> {
    if (row.batchId === null)
      throw new Error('Cannot advance a Bash monitor without a pending batch');

    const grew = sql`(${bashMonitors.stdoutObserved} > ${row.stdoutObserved} or ${bashMonitors.stderrObserved} > ${row.stderrObserved})`;

    const [remaining] = await this.tx
      .update(bashMonitors)
      .set({
        batchId: sql`case when ${grew} then ${randomUUID()}::uuid end`,
        eligibleAt: sql`case when ${grew} then ${bashMonitors.eligibleAt} end`,
        stdoutReported: reported.stdout,
        stderrReported: reported.stderr,
      })
      .where(and(monitored(row), eq(bashMonitors.batchId, row.batchId)))
      .returning();

    return remaining?.batchId == null ? undefined : remaining;
  }

  /** The old batch cannot be withdrawn twice or affect a later batch. */
  async withdraw(key: MonitorKey, batchId: string): Promise<boolean> {
    const now = await this.lockChat(key);

    if (now === undefined) return false;
    await this.expire(key, now);

    const [withdrawn] = await this.tx
      .update(bashMonitors)
      .set({
        batchId: null,
        eligibleAt: null,
        stdoutReported: sql`${bashMonitors.stdoutObserved}`,
        stderrReported: sql`${bashMonitors.stderrObserved}`,
      })
      .where(and(monitored(key), eq(bashMonitors.batchId, batchId)))
      .returning({ id: bashMonitors.id });

    return withdrawn !== undefined;
  }

  private async arm(
    job: ChatJob,
    seconds: number,
    baseline?: AttachBaseline,
    signal?: AbortSignal,
  ): Promise<ArmResult> {
    const now = await this.lockChat(job);
    signal?.throwIfAborted();

    if (now === undefined) return { state: 'not_found' };
    await this.expire(job, now);

    const bound = await new ChatJobsRepository(this.tx).findById(
      job.chatId,
      job.ownerUserId,
      job.id,
    );

    if (bound?.kind !== 'bash') return { state: 'not_found' };

    if (bound.state !== 'running') return { state: 'job_settled' };

    if (
      baseline !== undefined &&
      (baseline.daemonInstanceId !== bound.daemonInstanceId ||
        baseline.daemonJobId !== bound.daemonJobId)
    )
      return { state: 'not_found' };

    const active = await this.tx
      .select()
      .from(bashMonitors)
      .where(and(inChat(job), inArray(bashMonitors.state, LIVE)))
      .limit(MAX_MONITORS_PER_CHAT);

    const duplicate = active.find((row) => row.jobId === job.id);

    if (duplicate !== undefined) return { state: 'armed', monitor: duplicate };

    if (active.length >= MAX_MONITORS_PER_CHAT) return { state: 'limit' };

    if (baseline !== undefined) {
      const latest = await this.latestForJob(job);

      if ((latest?.id ?? null) !== baseline.previousId)
        return { state: 'source_changed' };
    }

    return this.insert(job, { now, seconds, baseline });
  }

  private async insert(
    job: ChatJob,
    {
      now,
      seconds,
      baseline,
    }: { now: Date; seconds: number; baseline?: AttachBaseline },
  ): Promise<ArmResult> {
    // The Chat lock serializes arms. Keep replacement order on a clock step.
    const nextCreatedAt = this.tx
      .select({
        afterPrevious: sql`max(${bashMonitors.createdAt}) + interval '1 microsecond'`,
      })
      .from(bashMonitors)
      .where(and(inChat(job), eq(bashMonitors.jobId, job.id)));

    const [monitor] = await this.tx
      .insert(bashMonitors)
      .values({
        chatId: job.chatId,
        ownerUserId: job.ownerUserId,
        jobId: job.id,
        state: baseline === undefined ? 'starting' : 'active',
        createdAt: sql`greatest(clock_timestamp(), (${nextCreatedAt}))`,
        expiresAt: after(now, seconds * 1000),
        ...(baseline !== undefined && {
          observeAt: after(now, Math.min(OBSERVE_INTERVAL_MS, 500 * seconds)),
          observedAt: now,
          stdoutBaseline: baseline.stdout,
          stdoutObserved: baseline.stdout,
          stdoutReported: baseline.stdout,
          stdoutTruncated: baseline.stdoutTruncated,
          stderrBaseline: baseline.stderr,
          stderrObserved: baseline.stderr,
          stderrReported: baseline.stderr,
          stderrTruncated: baseline.stderrTruncated,
        }),
      })
      .returning();

    return { state: 'armed', monitor };
  }

  async expireDue(scope: Scope): Promise<void> {
    const now = await this.lockChat(scope);

    if (now !== undefined) await this.expire(scope, now);
  }

  private async lockChat(scope: Scope): Promise<Date | undefined> {
    const chats = new ChatsRepository(this.tx);
    const chat = await chats.lock(scope.chatId, scope.ownerUserId);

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

  private async expire(scope: Scope, now: Date): Promise<void> {
    await this.retire(scope, 'expired', lte(bashMonitors.expiresAt, now));
  }

  private async retire(
    scope: Scope,
    state: 'stopped' | 'denied' | 'expired',
    match?: SQL,
  ): Promise<boolean> {
    const stopped = await this.tx
      .update(bashMonitors)
      .set({ state, observeAt: null, batchId: null, eligibleAt: null })
      .where(
        and(
          inChat(scope),
          inArray(bashMonitors.state, [...LIVE, 'settled']),
          match,
        ),
      )
      .returning({ id: bashMonitors.id });

    if (!stopped.length) return false;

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
}

/** Use only under the Chat lock and after checking current standing policy. */
export function eligibleMonitorBatches(
  tx: Db,
  scope: Scope,
  now: Date,
  selection?: MonitorBatchSelection,
): Promise<Array<BashMonitor>> {
  return tx
    .select()
    .from(bashMonitors)
    .where(
      and(
        inChat(scope),
        selection?.monitorId === undefined
          ? undefined
          : eq(bashMonitors.id, selection.monitorId),
        inArray(bashMonitors.state, DELIVERABLE),
        gt(bashMonitors.expiresAt, now),
        selection?.includeUnready
          ? isNotNull(bashMonitors.eligibleAt)
          : lte(bashMonitors.eligibleAt, now),
      ),
    )
    .orderBy(bashMonitors.eligibleAt, bashMonitors.id);
}

function nextObservation(
  row: BashMonitor,
  sample: BashMonitorPosition | undefined,
  now: Date,
): Partial<typeof bashMonitors.$inferInsert> {
  if (
    sample === undefined ||
    sample.stdout < row.stdoutObserved ||
    sample.stderr < row.stderrObserved
  )
    return { state: 'stale', observeAt: after(now, STALE_INTERVAL_MS) };

  const grew =
    sample.stdout > row.stdoutObserved || sample.stderr > row.stderrObserved;

  const firstGrowth = grew && row.batchId === null;

  return {
    state: 'active',
    observeAt: after(now, OBSERVE_INTERVAL_MS),
    observedAt: now,
    stdoutObserved: sample.stdout,
    stderrObserved: sample.stderr,
    stdoutTruncated: sample.stdoutTruncated,
    stderrTruncated: sample.stderrTruncated,
    ...(firstGrowth && {
      batchId: randomUUID(),
      eligibleAt:
        after(now, BATCH_MS) < row.expiresAt ? after(now, BATCH_MS) : now,
    }),
  };
}

function isLive(row: BashMonitor): boolean {
  return LIVE.some((state) => state === row.state);
}

function sameObservation(
  row: BashMonitor,
  sampled: BashMonitor,
  now: Date,
): boolean {
  return (
    OBSERVABLE.some((state) => state === row.state) &&
    row.observeAt !== null &&
    row.observeAt <= now &&
    row.observeAt.getTime() === sampled.observeAt?.getTime() &&
    row.expiresAt > now
  );
}

function inChat(scope: Scope) {
  return and(
    eq(bashMonitors.chatId, scope.chatId),
    eq(bashMonitors.ownerUserId, scope.ownerUserId),
  );
}

function monitored(key: MonitorKey) {
  return and(inChat(key), eq(bashMonitors.id, key.id));
}

function after(time: Date, ms: number): Date {
  return new Date(time.getTime() + ms);
}
