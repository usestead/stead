import { Inject, Injectable } from '@nestjs/common';
import { parsePathScheme } from '@workspace/native-file-tools';
import {
  createMonitorNoticeItem,
  type MonitorStreamExcerpt,
} from '../../chats/monitor-context-item';
import type {
  BashMonitor,
  ChatDelivery,
  ChatJob,
  Monitor,
} from '../../db/schema';
import type { Db } from '../../db/tenant-db.service';
import type { MonitorDelayReason } from '../../runs/monitor-run.service';
import type {
  AttachMonitor,
  MonitorBatch,
  MonitorBatchSelection,
  MonitorInspection,
  MonitorScope,
  MonitorSource,
} from '../../runs/monitor-source';
import type { EndedMonitor } from '../../runs/monitor-store';
import { BashMonitorObserver } from '../bash-monitor-observer.service';
import { bashMonitorEnd } from './bash-monitor-end';
import { BashMonitorStore } from './bash-monitor-store';
import { attachBashMonitor } from './bash-monitor-admission';
import { ChatJobsRepository } from '../chat-jobs.repository';
import { formatJobLocator, JOB_SCHEME } from '../job-locator';

@Injectable()
export class BashMonitorSource implements MonitorSource {
  constructor(
    @Inject(BashMonitorObserver)
    private readonly observer: Pick<
      BashMonitorObserver,
      | 'allowsSource'
      | 'arrange'
      | 'allowedBatches'
      | 'readExcerpt'
      | 'schedule'
      | 'enqueueBatch'
    >,
  ) {}

  readonly kind = 'bash';

  claims(path: string): boolean {
    return parsePathScheme(path)?.scheme === JOB_SCHEME;
  }

  readonly attach: AttachMonitor = async (context, input) => {
    const result = await attachBashMonitor(context, input, (tx, row) =>
      this.observer.arrange(tx, row),
    );

    return presentAttachment(result);
  };

  async batches(
    tx: Db,
    scope: MonitorScope,
    now: Date,
    selection?: MonitorBatchSelection,
  ): Promise<Array<MonitorBatch>> {
    const batches = await this.observer.allowedBatches(
      tx,
      scope,
      now,
      selection,
    );

    return batches.map((batch) => this.deliveryBatch(batch));
  }

  async inspect(
    tx: Db,
    monitors: ReadonlyArray<Monitor>,
    now: Date,
    delay: MonitorDelayReason | null,
  ): Promise<Array<MonitorInspection>> {
    const store = new BashMonitorStore(tx);
    const rows = await store.byIds(monitors.map(({ id }) => id));

    const bindings = await new ChatJobsRepository(tx).listBackgroundBindings(
      monitors[0],
      rows.map(({ jobId }) => jobId),
    );

    const jobs = new Map(bindings.map((job) => [job.id, job]));
    const views: Array<MonitorInspection> = [];

    for (const row of rows) {
      const job = jobs.get(row.jobId);

      if (!job) continue;

      if (row.state === 'denied' || !this.observer.allowsSource(job)) {
        if (row.state !== 'denied') await store.stop(row, 'denied');
        views.push({ id: row.id, state: 'denied' });
      } else {
        views.push(
          inspectMonitor({ ...row, state: row.state }, job, now, delay),
        );
      }
    }

    return views;
  }

  withdrawn(tx: Db, monitorId: string): Promise<void> {
    return new BashMonitorStore(tx).skipReported(monitorId);
  }

  end(tx: Db, ended: ReadonlyArray<EndedMonitor>): Promise<void> {
    return bashMonitorEnd.end(tx, ended);
  }

  private deliveryBatch({
    row,
    job,
    item,
  }: {
    row: BashMonitor;
    job: ChatJob;
    item: ChatDelivery;
  }): MonitorBatch {
    if (row.eligibleAt === null)
      throw new Error('Pending Bash monitor batch has no eligibility time');

    return {
      monitorId: row.id,
      source: formatJobLocator(job.kind, job.seq),
      delivery: item,
      eligibleAt: row.eligibleAt,
      revision: batchRevision(row, job),
      retry: async (tx, due) => {
        if (due < row.expiresAt)
          await this.observer.schedule(tx, row, 'deliver', due);
      },
      prepare: (runId) => this.prepareBatch(runId, row, job),
    };
  }

  private async prepareBatch(
    runId: string,
    row: BashMonitor,
    job: ChatJob,
  ): ReturnType<MonitorBatch['prepare']> {
    const locator = formatJobLocator(job.kind, job.seq);
    const reported = { stdout: row.stdoutReported, stderr: row.stderrReported };

    const streams = (
      await Promise.all([
        this.prepareStream(job, row, {
          stream: 'stdout',
          locator,
          start: reported.stdout,
        }),
        this.prepareStream(job, row, {
          stream: 'stderr',
          locator,
          start: reported.stderr,
        }),
      ])
    ).filter((entry) => entry !== undefined);

    for (const { stream, end } of streams) reported[stream] = end;

    return {
      advance: async (tx) => {
        const remaining = await new BashMonitorStore(tx).advanceBatch(
          row,
          reported,
        );

        if (remaining) await this.observer.enqueueBatch(tx, remaining);
      },
      item: createMonitorNoticeItem({
        runId,
        id: row.id,
        locator,
        streams,
      }),
    };
  }

  private async prepareStream(
    job: ChatJob,
    row: BashMonitor,
    {
      stream,
      locator,
      start,
    }: { stream: 'stdout' | 'stderr'; locator: string; start: number },
  ): Promise<
    (MonitorStreamExcerpt & { stream: 'stdout' | 'stderr' }) | undefined
  > {
    const end = stream === 'stdout' ? row.stdoutObserved : row.stderrObserved;

    const truncated =
      stream === 'stdout' ? row.stdoutTruncated : row.stderrTruncated;

    if (end === start) return undefined;

    const excerpt = await this.observer.readExcerpt(job, {
      stream,
      start,
      end,
    });

    if (excerpt.reportedThrough === start && !excerpt.omitted && !truncated)
      return undefined;

    return {
      ...excerpt,
      stream,
      locator: `${locator}/${stream}`,
      start,
      end: excerpt.reportedThrough,
      truncated,
    };
  }
}

// Observed ends only grow. The pinned capture, report positions, and truncation still fence disclosure.
function batchRevision(row: BashMonitor, job: ChatJob): string {
  return JSON.stringify([
    row.stdoutReported,
    row.stderrReported,
    row.stdoutTruncated,
    row.stderrTruncated,
    job.daemonInstanceId,
    job.daemonJobId,
  ]);
}

function inspectMonitor(
  row: BashMonitor & { state: Exclude<BashMonitor['state'], 'denied'> },
  job: ChatJob,
  now: Date,
  delay: MonitorDelayReason | null,
): MonitorInspection {
  return {
    id: row.id,
    sourceKind: 'bash',
    state: row.state,
    jobId: job.id,
    source: formatJobLocator(job.kind, job.seq),
    expiresAt: row.expiresAt,
    observedAt: row.observedAt,
    delayReason:
      row.eligibleAt === null
        ? null
        : row.eligibleAt > now
          ? 'batch_window'
          : delay,
    staleReason: row.staleReason,
    staleSince: row.staleSince,
    gapReason: null,
    gapStart: null,
    gapEnd: null,
    stdoutTruncated: row.stdoutTruncated,
    stderrTruncated: row.stderrTruncated,
  };
}

function presentAttachment(
  result: Awaited<ReturnType<typeof attachBashMonitor>>,
): Awaited<ReturnType<AttachMonitor>> {
  if (result.state !== 'armed') return { status: 'error', type: result.state };

  const { monitor, source } = result;

  return {
    status: 'success',
    id: monitor.id,
    source,
    state: monitor.state,
    expiresAt: monitor.expiresAt.toISOString(),
    baseline: {
      stdout: monitor.stdoutBaseline,
      stderr: monitor.stderrBaseline,
    },
  };
}
