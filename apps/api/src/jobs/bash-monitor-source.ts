import { Inject, Injectable } from '@nestjs/common';
import {
  createMonitorNoticeItem,
  type MonitorStreamExcerpt,
} from '../chats/monitor-context-item';
import type { BashMonitor, ChatDelivery, ChatJob } from '../db/schema';
import type { Db } from '../db/tenant-db.service';
import type {
  AttachMonitor,
  MonitorBatch,
  MonitorScope,
  MonitorSource,
} from '../runs/monitor-source';
import { BashMonitorObserver } from './bash-monitor-observer.service';
import { BashMonitorStore } from './bash-registry/bash-monitor-store';
import { attachBashMonitor } from './bash-registry/bash-monitor-admission';
import { formatJobLocator } from './job-locator';

const failureMessages = {
  invalid_path: 'Supply a bare job://bash-N locator from this Chat.',
  invalid_duration: 'Monitor duration must be from 1 through 7200 seconds.',
  not_found: 'No matching background Bash job is available in this Chat.',
  job_settled: 'That Bash job has already settled.',
  limit: 'This Chat already has eight active monitors.',
  unavailable: 'A live capture baseline is unavailable.',
  permission_denied: 'The monitor or its source is not permitted.',
  source_changed: 'The source changed while Stead took a baseline.',
};

@Injectable()
export class BashMonitorSource implements MonitorSource {
  constructor(
    @Inject(BashMonitorObserver)
    private readonly observer: Pick<
      BashMonitorObserver,
      'arrange' | 'allowedBatches' | 'readExcerpt' | 'schedule' | 'enqueueBatch'
    >,
  ) {}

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
    includeUnready = false,
  ): Promise<Array<MonitorBatch>> {
    const batches = await this.observer.allowedBatches(
      tx,
      scope,
      now,
      includeUnready,
    );

    return batches.map((batch) => this.deliveryBatch(batch));
  }

  archive(tx: Db, scope: MonitorScope): Promise<void> {
    return new BashMonitorStore(tx).archive(scope);
  }

  withdraw(
    tx: Db,
    scope: MonitorScope,
    batch: { monitorId: string; deliveryId: string },
  ): Promise<boolean> {
    return new BashMonitorStore(tx).withdraw(
      { ...scope, id: batch.monitorId },
      batch.deliveryId,
    );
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

function presentAttachment(
  result: Awaited<ReturnType<typeof attachBashMonitor>>,
): Awaited<ReturnType<AttachMonitor>> {
  if (result.state !== 'armed')
    return {
      status: 'error',
      type: result.state,
      message: failureMessages[result.state],
    };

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
