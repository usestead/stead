import {
  BASH_BOUNDS,
  JobState,
  OutputStream,
  type Job,
} from '@workspace/machine-protocol';

import { type ChatJob } from '../../db/schema';
import { type MachineConnector } from '../../machines/machine-connector.service';
import { bashOutputExcerpt, type BashOutputExcerpt } from '../bash-contract';
import { type BashMonitorPosition } from './bash-monitor-store';

type JobConnector = Pick<MachineConnector, 'jobsClient'>;

type JobBinding = Pick<
  ChatJob,
  'machineName' | 'daemonInstanceId' | 'daemonJobId' | 'ownerUserId'
>;

type JobSession = Awaited<ReturnType<JobConnector['jobsClient']>>;

export type BashObservation =
  | { readonly state: 'running'; readonly position: BashMonitorPosition }
  | { readonly state: 'settled' | 'unavailable' };

/** The caller must positively admit the pinned job and both stream locators. */
export async function observeBashJob(
  connector: JobConnector,
  binding: JobBinding,
  signal?: AbortSignal,
): Promise<BashObservation> {
  try {
    const session = await pinnedSession(connector, binding);

    if (session === undefined) return { state: 'unavailable' };

    const { job } = await session.client.getJob(
      { jobId: binding.daemonJobId, owner: binding.ownerUserId },
      session.callOptions(signal && { signal }),
    );

    if (
      job?.id !== binding.daemonJobId ||
      job.owner !== binding.ownerUserId ||
      job.state === JobState.UNSPECIFIED
    )
      return { state: 'unavailable' };

    if (job.state !== JobState.RUNNING) return { state: 'settled' };

    const position = capturePosition(job);

    return position === undefined
      ? { state: 'unavailable' }
      : { state: 'running', position };
  } catch {
    return { state: 'unavailable' };
  }
}

function capturePosition(job: Job): BashMonitorPosition | undefined {
  const stdout = job.stdout?.bytes;
  const stderr = job.stderr?.bytes;

  // Store exact positions or refuse the sample. PostgreSQL integer columns
  // must not wrap if a daemon reports a larger capture than they can hold.
  if (
    stdout === undefined ||
    stderr === undefined ||
    !storedPosition(stdout) ||
    !storedPosition(stderr)
  )
    return undefined;

  return {
    stdout: Number(stdout),
    stderr: Number(stderr),
    stdoutTruncated: job.stdout?.truncated === true,
    stderrTruncated: job.stderr?.truncated === true,
  };
}

function storedPosition(bytes: bigint): boolean {
  return bytes >= 0n && bytes <= 0x7f_ff_ff_ffn;
}

export type BashExcerptRange = {
  readonly stream: 'stdout' | 'stderr';
  readonly start: number;
  readonly end: number;
};

/** Resolve an observed range from the daemon, never from a transformed artifact. */
export async function readBashExcerpt(
  connector: JobConnector,
  binding: JobBinding,
  range: BashExcerptRange,
  credentials: ReadonlyArray<string>,
): Promise<BashOutputExcerpt> {
  const prefix = await readCapturePrefix(connector, binding, range).catch(
    () => undefined,
  );

  return bashOutputExcerpt(prefix, range, credentials);
}

async function readCapturePrefix(
  connector: JobConnector,
  binding: JobBinding,
  range: BashExcerptRange,
): Promise<Buffer | undefined> {
  // Match the existing live job-reader byte bound. A zero limit would ask
  // the daemon for the entire output, so never send it over the wire.
  if (range.end <= 0 || range.end > BASH_BOUNDS.outputBound * 4)
    return undefined;

  const session = await pinnedSession(connector, binding);

  if (session === undefined) return undefined;

  const chunks: Array<Uint8Array> = [];
  let offset = 0;

  for await (const chunk of session.client.readOutput(
    {
      jobId: binding.daemonJobId,
      owner: binding.ownerUserId,
      stream:
        range.stream === 'stdout' ? OutputStream.STDOUT : OutputStream.STDERR,
      offset: 0n,
      limit: BigInt(range.end),
    },
    session.callOptions(),
  )) {
    const end = offset + chunk.data.byteLength;

    if (chunk.offset !== BigInt(offset) || end > range.end || end === offset)
      return undefined;

    chunks.push(chunk.data);
    offset = end;
  }

  return offset === range.end ? Buffer.concat(chunks, offset) : undefined;
}

async function pinnedSession(
  connector: JobConnector,
  binding: JobBinding,
): Promise<JobSession | undefined> {
  const session = await connector.jobsClient(binding.machineName);

  return session.instanceId === binding.daemonInstanceId ? session : undefined;
}
