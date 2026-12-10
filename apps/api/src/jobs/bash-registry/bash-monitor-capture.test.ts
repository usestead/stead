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
  capture,
}: {
  instance?: string;
  owner?: string;
  state?: JobState;
  gap?: boolean;
  capture?: Buffer;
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

        if (capture) {
          yield create(ReadOutputResponseSchema, {
            offset: request.offset,
            data: capture.subarray(
              Number(request.offset),
              Number(request.offset + request.limit),
            ),
          });

          return;
        }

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
  const pinned = machine({ capture: Buffer.from('old new err') });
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
      offset: 1n,
      limit: 10n,
    },
  ]);
});

it('decodes an ASCII boundary without unrelated invalid UTF-8 lead-in', async () => {
  const pinned = machine({ capture: Buffer.from([255, 97, 97, 111, 107]) });

  await expect(
    readBashExcerpt(
      pinned.connector,
      binding,
      { stream: 'stdout', start: 3, end: 5 },
      [],
    ),
  ).resolves.toEqual({
    text: 'ok',
    reportedThrough: 5,
    omitted: false,
    unavailable: false,
  });
});

it('ignores invalid UTF-8 outside the required baseline context', async () => {
  const start = 1001;

  const capture = Buffer.concat([
    Buffer.from([0xff]),
    Buffer.alloc(1000, 0x61),
    Buffer.from('tests started'),
  ]);

  const pinned = machine({ capture });

  await expect(
    readBashExcerpt(
      pinned.connector,
      binding,
      { stream: 'stdout', start, end: capture.length },
      [],
    ),
  ).resolves.toEqual({
    text: 'tests started',
    reportedThrough: capture.length,
    omitted: false,
    unavailable: false,
  });
  expect(pinned.requests[0]?.offset).toBe(998n);

  capture[start - 1] = 0xff;
  capture[start] = 0x80;
  await expect(
    readBashExcerpt(
      pinned.connector,
      binding,
      { stream: 'stdout', start, end: capture.length },
      [],
    ),
  ).resolves.toMatchObject({ text: '', unavailable: true });
});

it('reads bounded late output with context for a split credential and UTF-8 character', async () => {
  const before = '😀'.repeat(50_000) + 'PRIVATE-';
  const capture = Buffer.from(`${before}VALUE fresh`);
  const pinned = machine({ capture });
  const start = Buffer.byteLength(before);

  await expect(
    readBashExcerpt(
      pinned.connector,
      binding,
      { stream: 'stdout', start, end: capture.length },
      ['PRIVATE-VALUE'],
    ),
  ).resolves.toEqual({
    text: '[REDACTED] fresh',
    reportedThrough: capture.length,
    omitted: false,
    unavailable: false,
  });
  expect(pinned.requests[0]?.offset).toBeGreaterThan(0n);
  expect(pinned.requests[0]?.limit).toBeLessThan(64n);

  const tail = await readBashExcerpt(
    pinned.connector,
    binding,
    { stream: 'stdout', start: 0, end: capture.length },
    ['PRIVATE-VALUE'],
  );

  expect(tail).toMatchObject({
    reportedThrough: capture.length,
    omitted: true,
    unavailable: false,
  });
  expect(tail.text).toMatch(/^😀+\[REDACTED\] fresh$/u);
  expect(tail.text.length).toBeLessThanOrEqual(2000);
  expect(pinned.requests[1]?.limit).toBeLessThanOrEqual(128_000n);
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
  expect(gapped.requests).toHaveLength(2);
  expect(gapped.requests[1]).toMatchObject({ offset: 1n, limit: 128_000n });
});
