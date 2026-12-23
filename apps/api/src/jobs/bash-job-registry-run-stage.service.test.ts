/**
 * Settlement writes the artifact parts as host files after the commit
 * (tool-artifacts "Artifacts are host files when bash can run"). The store is
 * a fake that answers one committed artifact; the files are real, in a private
 * `$TMPDIR` for each test. host-files.integration.test.ts proves the same path
 * against Postgres.
 */

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { create } from '@bufbuild/protobuf';
import { JobSchema, JobState } from '@workspace/machine-protocol';

import { type ChatJob } from '../db/schema';
import { type TenantRunner } from '../db/tenant-db.service';
import { BUILT_IN_DEFAULTS } from '../instance-config/stead-config-defaults';
import { artifactDirectory } from '../tools/artifacts';
import { BashJobRegistryRunStageService } from './bash-job-registry-run-stage.service';

const CREATED_AT = new Date('2026-11-02T12:00:00.123Z');

const row: ChatJob = {
  id: '00000000-0000-4000-8000-000000000010',
  chatId: '00000000-0000-4000-8000-000000000011',
  ownerUserId: 'owner',
  kind: 'bash',
  seq: 7,
  state: 'running',
  stoppedBy: null,
  runId: '00000000-0000-4000-8000-000000000012',
  toolCallId: 'call-1',
  intent: null,
  command: null,
  machineName: 'local-machine',
  daemonInstanceId: '00000000-0000-4000-8000-000000000013',
  daemonJobId: '0123456789abcdef0123456789abcdef',
  delivery: 'foreground',
  startedAt: new Date(0),
  settledAt: null,
  deadlineAt: null,
  stopRequestedAt: null,
  stopRequestedBy: null,
  result: null,
  outputs: ['stdout', 'stderr'],
  artifactId: null,
  artifactReadable: true,
  settings: { selector: 'test-model', permissionMode: 'default' },
};

let temporaryRoot: string;

beforeEach(() => {
  temporaryRoot = mkdtempSync(path.join(tmpdir(), 'job-host-files-'));
  vi.stubEnv('TMPDIR', temporaryRoot);
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(temporaryRoot, { recursive: true, force: true });
});

function part(name: string, content: string) {
  return {
    name,
    contentType: 'text/plain',
    content: Buffer.from(content),
    sha256: 'digest',
    byteSize: Buffer.byteLength(content),
    lineCount: 1,
    findings: null,
  };
}

async function settle(
  job: ChatJob,
  options: { allowed: Array<string>; local: string | undefined },
): Promise<void> {
  const tenantDb: TenantRunner = {
    runAs: vi.fn().mockResolvedValue({
      id: 'artifact-7',
      createdAt: CREATED_AT,
      parts: [part('stdout', 'hello\n'), part('stderr', '')],
    }),
  };

  const service = new BashJobRegistryRunStageService(
    tenantDb,
    {
      config: {
        ...BUILT_IN_DEFAULTS,
        tools: { ...BUILT_IN_DEFAULTS.tools, allowed: options.allowed },
        ...(options.local !== undefined && {
          machines: { local: options.local, hosts: {} },
        }),
      },
    },
    { startOnSettlement: () => Promise.resolve() },
    { wakeForChatInTransaction: () => Promise.resolve(false) },
  );

  await service.settle(
    job,
    create(JobSchema, { state: JobState.SUCCEEDED, exitCode: 0 }),
    {
      stdout: 'hello\n',
      stderr: '',
      truncated: false,
      truncatedStreams: { stdout: false, stderr: false },
    },
    false,
  );
}

function hostFile(stream: string): string {
  return path.join(artifactDirectory(row.chatId), 'bash-7', `${stream}.txt`);
}

describe('host files at job settlement', () => {
  it.each(['local-machine', 'another-machine'])(
    'writes the parts of a job that ran on %s, at the stored size and time',
    async (machineName) => {
      await settle(
        { ...row, machineName },
        { allowed: ['bash'], local: 'local-machine' },
      );

      expect(readFileSync(hostFile('stdout'), 'utf8')).toBe('hello\n');
      expect(statSync(hostFile('stderr')).size).toBe(0);

      // A fractional second can be stored just below the requested time, so
      // this accepts what the reconcile accepts: a difference below 1 ms.
      for (const stream of ['stdout', 'stderr']) {
        const { mtimeMs } = statSync(hostFile(stream));
        expect(Math.abs(mtimeMs - CREATED_AT.getTime())).toBeLessThan(1);
      }
    },
  );

  it.each([
    { when: 'bash is not offered', allowed: ['read'], local: 'local-machine' },
    {
      when: 'the process has no local Machine',
      allowed: ['bash'],
      local: undefined,
    },
  ])('writes no file when $when', async ({ allowed, local }) => {
    await settle(row, { allowed, local });

    expect(existsSync(path.join(temporaryRoot, 'stead'))).toBe(false);
  });

  it('settles the job when its host files cannot be written', async () => {
    // A directory at the file's place makes the final rename fail.
    mkdirSync(hostFile('stdout'), { recursive: true, mode: 0o700 });

    await expect(
      settle(row, { allowed: ['bash'], local: 'local-machine' }),
    ).resolves.toBeUndefined();

    expect(existsSync(hostFile('stderr'))).toBe(false);
  });
});
