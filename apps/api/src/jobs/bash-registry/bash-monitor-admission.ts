import { type BashMonitor, type ChatJob } from '../../db/schema';
import { type Db } from '../../db/tenant-db.service';
import {
  DEFAULT_PERMISSION_MODE,
  admitDerivedCall,
  admitPermission,
} from '../../tools/permissions';
import { type ToolContext } from '../../tools/types';
import { ChatJobsRepository } from '../chat-jobs.repository';
import { formatJobLocator, parseJobLocatorText } from '../job-locator';
import { observeBashJob } from './bash-monitor-capture';
import {
  BashMonitorStore,
  DEFAULT_MONITOR_SECONDS,
  MAX_MONITOR_SECONDS,
} from './bash-monitor-store';

/** A watch cannot inherit a one-Run bypass for observations or disclosure. */
export function allowsBashMonitorSource(
  context: ToolContext,
  seq: number,
): boolean {
  if (context.artifactReadable !== true) return false;

  const standing = { ...context, permissionMode: DEFAULT_PERMISSION_MODE };
  const path = formatJobLocator('bash', seq);

  const tool = admitPermission(standing, (evaluate) =>
    evaluate({ toolId: 'monitor', args: { path } }),
  );

  if (tool?.decision !== 'allow') return false;

  return [path, `${path}/stdout`, `${path}/stderr`].every((locator) => {
    const decision = admitDerivedCall(standing, {
      tool: 'read',
      args: { path: locator },
    });

    if (decision !== undefined)
      context.onDerivedDecision?.({
        decision,
        kind: 'canonical',
        url: locator,
      });

    return decision?.decision === 'allow';
  });
}

/** Arm against the currently bound Bash job after source admission. */
export async function attachBashMonitor(
  context: ToolContext,
  input: { readonly path: string; readonly durationSeconds?: number },
  schedule?: (tx: Db, row: BashMonitor) => Promise<void>,
) {
  const locator = parseJobLocatorText(input.path);
  const seconds = input.durationSeconds ?? DEFAULT_MONITOR_SECONDS;

  if (locator?.kind !== 'bash' || locator.output !== undefined)
    return { state: 'invalid_path' } as const;

  if (
    !Number.isInteger(seconds) ||
    seconds < 1 ||
    seconds > MAX_MONITOR_SECONDS
  )
    return { state: 'invalid_duration' } as const;

  const job = await context.ownerDb.run((tx) =>
    new ChatJobsRepository(tx).findByLocator(
      context.chatId,
      context.userId,
      locator.kind,
      locator.seq,
    ),
  );

  if (job === undefined) return { state: 'not_found' } as const;

  if (!allowsBashMonitorSource(context, job.seq))
    return { state: 'permission_denied' } as const;

  if (job.state !== 'running') return { state: 'job_settled' } as const;

  const attached = await attachAfterAdmission(context, job, seconds, schedule);

  return attached.state === 'armed'
    ? { ...attached, source: formatJobLocator('bash', job.seq) }
    : attached;
}

async function attachAfterAdmission(
  context: ToolContext,
  job: ChatJob,
  seconds: number,
  schedule?: (tx: Db, row: BashMonitor) => Promise<void>,
) {
  const signal = context.abortSignal;
  signal?.throwIfAborted();

  const preflight = await context.ownerDb.run(async (tx) => {
    const result = await new BashMonitorStore(tx).prepareAttach(job);
    signal?.throwIfAborted();

    return result;
  });

  if (preflight.state !== 'sample') return preflight;

  if (context.machines === undefined) return { state: 'unavailable' } as const;

  const observed = await observeBashJob(context.machines, job, signal);
  signal?.throwIfAborted();

  if (observed.state === 'settled') return { state: 'job_settled' } as const;

  if (observed.state !== 'running') return { state: 'unavailable' } as const;

  return context.ownerDb.run(async (tx) => {
    const attached = await new BashMonitorStore(tx).attach(
      job,
      { ...job, ...observed.position, previousId: preflight.previousId },
      seconds,
      signal,
    );

    signal?.throwIfAborted();

    if (attached.state === 'armed') await schedule?.(tx, attached.monitor);

    signal?.throwIfAborted();

    return attached;
  });
}
