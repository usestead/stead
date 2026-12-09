import { create } from '@bufbuild/protobuf';
import { createClient, createRouterTransport } from '@connectrpc/connect';
import {
  JobSchema,
  JobService,
  JobState,
  OutputStream,
  ReadOutputResponseSchema,
} from '@workspace/machine-protocol';

import { observeBashJob, readBashExcerpt } from './bash-monitor-capture';

const binding = {
  ownerUserId: 'owner-a',
  machineName: 'machine-a',
  daemonInstanceId: 'instance-a',
  daemonJobId: 'job-a',
};

function machine({
  instance = 'instance-a',
  owner = 'owner-a',
  state = JobState.RUNNING,
  gap = false,
} = {}) {
  const requests: Array<{
    owner: string;
    jobId: string;
    stream: OutputStream;
    limit: bigint;
    offset: bigint;
  }> = [];

  const observations: Array<{ owner: string; jobId: string }> = [];

  const transport = createRouterTransport((router) => {
    router.service(JobService, {
      getJob(request) {
        observations.push({ owner: request.owner, jobId: request.jobId });

        return {
          job: create(JobSchema, {
            state,
            id: 'job-a',
            owner,
            stdout: { bytes: 0n },
            stderr: { bytes: 11n, truncated: true },
          }),
        };
      },
      async *readOutput(request) {
        await Promise.resolve();
        requests.push({
          owner: request.owner,
          jobId: request.jobId,
          stream: request.stream,
          limit: request.limit,
          offset: request.offset,
        });
        yield create(ReadOutputResponseSchema, {
          offset: 0n,
          data: Buffer.from('old '),
        });
        yield create(ReadOutputResponseSchema, {
          offset: gap ? 5n : 4n,
          data: Buffer.from(gap ? 'TE-TEST' : 'new err'),
        });
      },
    });
  });

  const client = createClient(JobService, transport);

  const jobsClient = () =>
    Promise.resolve({
      client,
      callOptions: () => ({}),
      ended: Promise.resolve({ reason: 'closed' as const, established: true }),
      instanceId: instance,
    });

  return { connector: { jobsClient }, observations, requests };
}

it('pins the daemon and the returned job/owner before accepting capture counts', async () => {
  const wrongPin = machine({ instance: 'replacement' });
  const wrongOwner = machine({ owner: 'other-owner' });
  const pinned = machine();

  await expect(observeBashJob(wrongPin.connector, binding)).resolves.toEqual({
    state: 'unavailable',
  });
  expect(wrongPin.observations).toEqual([]);
  await expect(observeBashJob(wrongOwner.connector, binding)).resolves.toEqual({
    state: 'unavailable',
  });
  await expect(observeBashJob(pinned.connector, binding)).resolves.toEqual({
    state: 'running',
    position: {
      stdout: 0,
      stderr: 11,
      stdoutTruncated: false,
      stderrTruncated: true,
    },
  });
  expect(pinned.observations).toEqual([{ jobId: 'job-a', owner: 'owner-a' }]);
  expect(pinned.requests).toEqual([]);
});

it('does not use terminal capture counts as an observation', async () => {
  const settled = machine({ state: JobState.SUCCEEDED });

  await expect(observeBashJob(settled.connector, binding)).resolves.toEqual({
    state: 'settled',
  });
});

it('limits stderr reads to the accepted raw end and emits no text from before the baseline', async () => {
  const pinned = machine();
  const range = { stream: 'stderr' as const, start: 4, end: 11 };

  await expect(
    readBashExcerpt(pinned.connector, binding, range, []),
  ).resolves.toEqual({
    text: 'new err',
    reportedThrough: 11,
    omitted: false,
    unavailable: false,
  });
  expect(pinned.requests).toEqual([
    {
      jobId: 'job-a',
      owner: 'owner-a',
      stream: OutputStream.STDERR,
      offset: 0n,
      limit: 11n,
    },
  ]);
});

it('does not infer output across a capture gap or read an unbounded range', async () => {
  const gapped = machine({ gap: true });

  await expect(
    readBashExcerpt(
      gapped.connector,
      binding,
      { stream: 'stdout', start: 5, end: 12 },
      ['PRIVA-TE-TEST'],
    ),
  ).resolves.toEqual({
    text: '',
    reportedThrough: 12,
    omitted: true,
    unavailable: true,
  });
  await expect(
    readBashExcerpt(
      gapped.connector,
      binding,
      { stream: 'stdout', start: 0, end: 128_001 },
      [],
    ),
  ).resolves.toMatchObject({ unavailable: true });
  expect(gapped.requests).toHaveLength(1);
});
