import { type BashMonitor, type ChatJob, type Run } from '../../db/schema';
import { formatJobLocator } from '../../jobs/job-locator';
import { isTerminalRunStatus } from '../run-status';

export const monitorDelayReasons = [
  'batch_window',
  'run_active',
  'awaiting_jobs',
  'awaiting_quota',
  'wake_limit',
  'run_unavailable',
] as const;

type DelayReason = (typeof monitorDelayReasons)[number];

export type MonitorInspection =
  | { id: string; state: 'denied' }
  | {
      id: string;
      state: Exclude<BashMonitor['state'], 'denied'>;
      jobId: string;
      source: string;
      expiresAt: Date;
      observedAt: Date | null;
      delayReason: DelayReason | null;
      stdoutTruncated: boolean;
      stderrTruncated: boolean;
    };

export function inspectMonitor(
  row: BashMonitor & { state: Exclude<BashMonitor['state'], 'denied'> },
  job: ChatJob,
  now: Date,
  delay: DelayReason | null,
): MonitorInspection {
  return {
    id: row.id,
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
    stdoutTruncated: row.stdoutTruncated,
    stderrTruncated: row.stderrTruncated,
  };
}

export function monitorDelay(
  status: Run['status'] | undefined,
  blocked: boolean,
): DelayReason | null {
  switch (status) {
    case 'awaiting_jobs':
      return 'awaiting_jobs';
    case 'awaiting_quota':
      return 'awaiting_quota';
    case 'completed':
      return blocked ? 'wake_limit' : null;
    default:
      return status === undefined || isTerminalRunStatus(status)
        ? 'run_unavailable'
        : 'run_active';
  }
}
