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
  const bound = BASH_BOUNDS.outputBound * 4;

  const context =
    credentials.reduce(
      (longest, value) => Math.max(longest, Buffer.byteLength(value)),
      0,
    ) + 3; // A window can start inside a four-byte character.

  const offset =
    range.end <= bound ? 0 : Math.max(range.start - context, range.end - bound);

  const start =
    offset === 0 ? range.start : Math.max(range.start, offset + context);

  if (start >= range.end)
    return bashOutputExcerpt(undefined, range, credentials);

  const capture = await readCaptureWindow(
    connector,
    binding,
    range,
    offset,
  ).catch(() => undefined);

  return bashOutputExcerpt(capture, range, credentials, { offset, start });
}

async function readCaptureWindow(
  connector: JobConnector,
  binding: JobBinding,
  range: BashExcerptRange,
  start: number,
): Promise<Buffer | undefined> {
  const session = await pinnedSession(connector, binding);

  if (session === undefined) return undefined;

  const chunks: Array<Uint8Array> = [];
  let offset = start;

  for await (const chunk of session.client.readOutput(
    {
      jobId: binding.daemonJobId,
      owner: binding.ownerUserId,
      stream:
        range.stream === 'stdout' ? OutputStream.STDOUT : OutputStream.STDERR,
      offset: BigInt(start),
      limit: BigInt(range.end - start),
    },
    session.callOptions(),
  )) {
    const end = offset + chunk.data.byteLength;

    if (chunk.offset !== BigInt(offset) || end > range.end || end === offset)
      return undefined;

    chunks.push(chunk.data);
    offset = end;
  }

  return offset === range.end
    ? Buffer.concat(chunks, offset - start)
    : undefined;
}

async function pinnedSession(
  connector: JobConnector,
  binding: JobBinding,
): Promise<JobSession | undefined> {
  const session = await connector.jobsClient(binding.machineName);

  return session.instanceId === binding.daemonInstanceId ? session : undefined;
}
