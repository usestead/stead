import { randomUUID } from 'node:crypto';
import {
  and,
  desc,
  eq,
  getTableColumns,
  gt,
  inArray,
  lte,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';

import {
  bashMonitorCursors as cursors,
  monitors,
  type BashMonitor,
  type ChatJob,
} from '../../db/schema';
import { type Db } from '../../db/tenant-db.service';
import type { MonitorBatchSelection } from '../../runs/monitor-source';
import {
  LIVE_MONITOR_STATES as LIVE,
  MAX_MONITORS_PER_CHAT,
  MonitorStore,
} from '../../runs/monitor-store';
import { ChatJobsRepository } from '../chat-jobs.repository';
import { endBashMonitors } from './bash-monitor-end';
import { formatJobLocator } from '../job-locator';

export const DEFAULT_MONITOR_SECONDS = 1800;
export const MAX_MONITOR_SECONDS = 7200;
const OBSERVE_INTERVAL_MS = 2000;
const STALE_INTERVAL_MS = 10_000;
const BATCH_MS = 5000;
const OBSERVABLE = ['active', 'stale'] as const;

const ENDED_COLUMNS = {
  id: monitors.id,
  sourceKind: monitors.sourceKind,
  chatId: monitors.chatId,
};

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

const bashColumns = {
  ...getTableColumns(monitors),
  jobId: cursors.jobId,
  stdoutBaseline: cursors.stdoutBaseline,
  stderrBaseline: cursors.stderrBaseline,
  stdoutObserved: cursors.stdoutObserved,
  stderrObserved: cursors.stderrObserved,
  stdoutReported: cursors.stdoutReported,
  stderrReported: cursors.stderrReported,
  stdoutTruncated: cursors.stdoutTruncated,
  stderrTruncated: cursors.stderrTruncated,
};

type BashPatch = {
  readonly common?: Partial<typeof monitors.$inferInsert>;
  readonly cursor?: Partial<typeof cursors.$inferInsert>;
};

/**
 * Owns transitions over persisted positions. Daemon I/O stays outside the Chat
 * lock. A commit rechecks the source and fences on the original monitor and due
 * observation, so delayed I/O cannot revive it or overwrite a newer sample.
 * Lifecycle operations come from the common `MonitorStore`, scoped to Bash.
 */
export class BashMonitorStore {
  private readonly common: MonitorStore;

  constructor(private readonly tx: Db) {
    this.common = new MonitorStore(tx, endBashMonitors, 'bash');
  }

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
    const now = await this.common.lockChat(job);

    if (now === undefined) return { state: 'not_found' };
    await this.common.expire(job, now);

    const latest = await this.latestForJob(job);

    if (latest !== undefined && isLive(latest))
      return { state: 'armed', monitor: latest };

    return { state: 'sample', previousId: latest?.id ?? null };
  }

  private async latestForJob(job: ChatJob): Promise<BashMonitor | undefined> {
    const [row] = await this.select(and(inChat(job), eq(cursors.jobId, job.id)))
      .orderBy(desc(monitors.createdAt), desc(monitors.id))
      .limit(1);

    return row;
  }

  async find(key: MonitorKey): Promise<BashMonitor | undefined> {
    const [row] = await this.select(monitored(key));

    return row;
  }

  async reconcilableForJob(job: ChatJob): Promise<BashMonitor | undefined> {
    const [row] = await this.select(
      and(
        inChat(job),
        eq(cursors.jobId, job.id),
        or(
          eq(monitors.state, 'starting'),
          and(
            inArray(monitors.state, OBSERVABLE),
            gt(monitors.expiresAt, sql`now()`),
            lte(monitors.observeAt, sql`now() - interval '30 seconds'`),
          ),
        ),
      ),
    );

    return row;
  }

  async settleSource(job: ChatJob): Promise<void> {
    const now = await this.common.lockChat(job);

    if (now === undefined) return;
    await this.common.expire(job, now);

    await this.common.end(
      await this.tx
        .update(monitors)
        .set({ state: 'settled', observeAt: null })
        .where(
          and(
            inChat(job),
            eq(monitors.sourceKey, job.id),
            inArray(monitors.state, LIVE),
          ),
        )
        .returning(ENDED_COLUMNS),
    );
  }

  async confirmLaunch(
    job: ChatJob,
    monitorId: string,
  ): Promise<BashMonitor | undefined> {
    const now = await this.common.lockChat(job);

    if (now === undefined) return undefined;
    await this.common.expire(job, now);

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

    const [row] = await this.patch(
      and(
        monitored({ ...job, id: monitorId }),
        eq(monitors.sourceKey, job.id),
        eq(monitors.state, 'starting'),
      ),
      { common: { state: 'active', observeAt: now, observedAt: now } },
    );

    return row;
  }

  async record(
    sampled: BashMonitor,
    sample: BashMonitorPosition | 'settled' | undefined,
  ): Promise<{ row: BashMonitor; createdBatch: boolean } | undefined> {
    const now = await this.common.lockChat(sampled);

    if (now === undefined) return undefined;
    await this.common.expire(sampled, now);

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
        ? { common: { state: 'settled' as const, observeAt: null } }
        : nextObservation(row, sample, now);

    const [updated] = await this.patch(monitored(row), next);

    if (updated?.state === 'settled')
      await this.common.end([
        {
          id: updated.id,
          sourceKind: updated.sourceKind,
          chatId: updated.chatId,
        },
      ]);

    return (
      updated && {
        row: updated,
        createdBatch: row.batchId === null && updated.batchId !== null,
      }
    );
  }

  stop(key: MonitorKey, state: 'stopped' | 'denied'): Promise<boolean> {
    return this.common.stop(key, state);
  }

  expireDue(scope: Scope): Promise<void> {
    return this.common.expireDue(scope);
  }

  /** The caller already owns the Chat row lock in the archive transaction. */
  archive(scope: Scope): Promise<void> {
    return this.common.archive(scope);
  }

  async list(scope: Scope): Promise<Array<BashMonitor>> {
    return this.byIds((await this.common.list(scope)).map(({ id }) => id));
  }

  /** New observations can extend a prepared batch, but cannot undo its prefix. */
  async advanceBatch(
    row: BashMonitor,
    reported: { stdout: number; stderr: number },
  ): Promise<BashMonitor | undefined> {
    if (row.batchId === null)
      throw new Error('Cannot advance a Bash monitor without a pending batch');

    // The run commit holds the Chat lock, so this read cannot go stale.
    const [current] = await this.select(monitored(row));

    if (current?.batchId !== row.batchId) return undefined;

    const grew =
      current.stdoutObserved > row.stdoutObserved ||
      current.stderrObserved > row.stderrObserved;

    const [remaining] = await this.patch(monitored(row), {
      common: {
        batchId: grew ? randomUUID() : null,
        eligibleAt: grew ? current.eligibleAt : null,
      },
      cursor: {
        stdoutReported: reported.stdout,
        stderrReported: reported.stderr,
      },
    });

    return remaining?.batchId == null ? undefined : remaining;
  }

  /** A withdrawn batch is not reported, so its bytes are never disclosed. */
  async skipReported(monitorId: string): Promise<void> {
    await this.tx
      .update(cursors)
      .set({
        stdoutReported: sql`${cursors.stdoutObserved}`,
        stderrReported: sql`${cursors.stderrObserved}`,
      })
      .where(eq(cursors.monitorId, monitorId));
  }

  private async arm(
    job: ChatJob,
    seconds: number,
    baseline?: AttachBaseline,
    signal?: AbortSignal,
  ): Promise<ArmResult> {
    const now = await this.common.lockChat(job);
    signal?.throwIfAborted();

    if (now === undefined) return { state: 'not_found' };
    await this.common.expire(job, now);

    const refusal = await this.refuseUnbound(job, baseline);

    if (refusal !== undefined) return refusal;

    // The cap counts every source's monitors.
    const active = await new MonitorStore(this.tx, endBashMonitors).live(
      job,
      now,
    );

    const duplicate = active.find(
      (row) => row.sourceKind === 'bash' && row.sourceKey === job.id,
    );

    if (duplicate !== undefined) {
      const monitor = await this.find(duplicate);

      return monitor === undefined
        ? { state: 'not_found' }
        : { state: 'armed', monitor };
    }

    if (active.length >= MAX_MONITORS_PER_CHAT) return { state: 'limit' };

    if (baseline !== undefined) {
      const latest = await this.latestForJob(job);

      if ((latest?.id ?? null) !== baseline.previousId)
        return { state: 'source_changed' };
    }

    return this.insert(job, { now, seconds, baseline });
  }

  /** The job must still be the running Bash job that the baseline sampled. */
  private async refuseUnbound(
    job: ChatJob,
    baseline?: AttachBaseline,
  ): Promise<ArmResult | undefined> {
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

    return undefined;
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
        afterPrevious: sql`max(${monitors.createdAt}) + interval '1 microsecond'`,
      })
      .from(monitors)
      .where(and(inChat(job), eq(monitors.sourceKey, job.id)));

    const [monitor] = await this.tx
      .insert(monitors)
      .values({
        chatId: job.chatId,
        ownerUserId: job.ownerUserId,
        sourceKind: 'bash',
        source: formatJobLocator('bash', job.seq),
        sourceKey: job.id,
        state: baseline === undefined ? 'starting' : 'active',
        createdAt: sql`greatest(clock_timestamp(), (${nextCreatedAt}))`,
        expiresAt: after(now, seconds * 1000),
        ...(baseline !== undefined && {
          observeAt: after(now, Math.min(OBSERVE_INTERVAL_MS, 500 * seconds)),
          observedAt: now,
        }),
      })
      .returning({ id: monitors.id });

    await this.tx.insert(cursors).values(cursorRow(monitor.id, job, baseline));

    const [row] = await this.byIds([monitor.id]);

    return { state: 'armed', monitor: row };
  }

  /** Use only under the Chat lock and after checking current standing policy. */
  async eligible(
    scope: Scope,
    now: Date,
    selection?: MonitorBatchSelection,
  ): Promise<Array<BashMonitor>> {
    const rows = await this.common.eligible(scope, now, selection);

    return this.byIds(rows.map(({ id }) => id));
  }

  private select(where: SQL | undefined) {
    return this.tx
      .select(bashColumns)
      .from(monitors)
      .innerJoin(cursors, eq(cursors.monitorId, monitors.id))
      .where(where);
  }

  /** Reads the rows back in the order of the ids. */
  async byIds(ids: Array<string>): Promise<Array<BashMonitor>> {
    if (!ids.length) return [];

    const rows = new Map(
      (await this.select(inArray(monitors.id, ids))).map((row) => [
        row.id,
        row,
      ]),
    );

    return ids.flatMap((id) => rows.get(id) ?? []);
  }

  /** Applies one change to the common row and the cursors, and reads the result. */
  private async patch(
    where: SQL | undefined,
    { common, cursor }: BashPatch,
  ): Promise<Array<BashMonitor>> {
    const ids = (
      common === undefined
        ? await this.tx.select({ id: monitors.id }).from(monitors).where(where)
        : await this.tx
            .update(monitors)
            .set(common)
            .where(where)
            .returning({ id: monitors.id })
    ).map(({ id }) => id);

    if (ids.length && cursor !== undefined)
      await this.tx
        .update(cursors)
        .set(cursor)
        .where(inArray(cursors.monitorId, ids));

    return this.byIds(ids);
  }
}

/** Use only under the Chat lock and after checking current standing policy. */
export function eligibleMonitorBatches(
  tx: Db,
  scope: Scope,
  now: Date,
  selection?: MonitorBatchSelection,
): Promise<Array<BashMonitor>> {
  return new BashMonitorStore(tx).eligible(scope, now, selection);
}

function nextObservation(
  row: BashMonitor,
  sample: BashMonitorPosition | undefined,
  now: Date,
): BashPatch {
  if (
    sample === undefined ||
    sample.stdout < row.stdoutObserved ||
    sample.stderr < row.stderrObserved
  )
    return {
      common: { state: 'stale', observeAt: after(now, STALE_INTERVAL_MS) },
    };

  const grew =
    sample.stdout > row.stdoutObserved || sample.stderr > row.stderrObserved;

  const firstGrowth = grew && row.batchId === null;

  return {
    common: {
      state: 'active',
      observeAt: after(now, OBSERVE_INTERVAL_MS),
      observedAt: now,
      ...(firstGrowth && {
        batchId: randomUUID(),
        eligibleAt:
          after(now, BATCH_MS) < row.expiresAt ? after(now, BATCH_MS) : now,
      }),
    },
    cursor: {
      stdoutObserved: sample.stdout,
      stderrObserved: sample.stderr,
      stdoutTruncated: sample.stdoutTruncated,
      stderrTruncated: sample.stderrTruncated,
    },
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
    eq(monitors.chatId, scope.chatId),
    eq(monitors.ownerUserId, scope.ownerUserId),
    eq(monitors.sourceKind, 'bash'),
  );
}

function monitored(key: MonitorKey) {
  return and(inChat(key), eq(monitors.id, key.id));
}

function after(time: Date, ms: number): Date {
  return new Date(time.getTime() + ms);
}

function cursorRow(
  monitorId: string,
  job: ChatJob,
  baseline?: AttachBaseline,
): typeof cursors.$inferInsert {
  return {
    monitorId,
    chatId: job.chatId,
    ownerUserId: job.ownerUserId,
    jobId: job.id,
    ...(baseline !== undefined && {
      stdoutBaseline: baseline.stdout,
      stdoutObserved: baseline.stdout,
      stdoutReported: baseline.stdout,
      stdoutTruncated: baseline.stdoutTruncated,
      stderrBaseline: baseline.stderr,
      stderrObserved: baseline.stderr,
      stderrReported: baseline.stderr,
      stderrTruncated: baseline.stderrTruncated,
    }),
  };
}
