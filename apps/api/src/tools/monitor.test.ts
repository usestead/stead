import { type ToolContext } from './types';
import { monitorTool } from './monitor';
import { runTool } from './runner';
import { compileToolPermissionMap } from './permissions';
import { bindOwnerRunner } from '../db/tenant-db.service';
import { BashMonitorSource } from '../jobs/bash-registry/bash-monitor-source';
import * as bashAdmission from '../jobs/bash-registry/bash-monitor-admission';

afterEach(() => vi.restoreAllMocks());

const input = { path: 'job://bash-1', durationSeconds: 30 };

function context(allowed: boolean) {
  const admission = vi
    .spyOn(bashAdmission, 'attachBashMonitor')
    .mockResolvedValue({ state: 'job_settled' });

  const source = new BashMonitorSource({
    allowsSource: vi.fn(),
    arrange: vi.fn(),
    enqueueBatch: vi.fn(),
    allowedBatches: vi.fn(),
    readExcerpt: vi.fn(),
    schedule: vi.fn(),
  });

  const monitor = vi.fn(source.attach);

  const value: ToolContext = {
    ownerDb: bindOwnerRunner(
      {
        runAs() {
          throw new Error('test adapter does not read');
        },
      },
      'owner',
    ),
    userId: 'owner',
    chatId: 'chat',
    configuredCredentials: [],
    permissionMode: 'read-only',
    permissionPolicy: compileToolPermissionMap(
      allowed ? { monitor: { allow: true } } : {},
      'monitor-test',
    ),
    attachMonitor: monitor,
  };

  return { value, monitor, admission };
}

describe('Bash duration bounds', () => {
  it('refuses a duration above the Bash maximum without creating a monitor', async () => {
    const { value, admission } = context(true);
    admission.mockRestore();

    await expect(
      bashAdmission.attachBashMonitor(value, {
        path: 'job://bash-4',
        durationSeconds: 7201,
      }),
    ).resolves.toEqual({ state: 'invalid_duration' });
  });
});

describe('monitor tool admission', () => {
  it.each([
    { path: '' },
    { path: 'job://bash-1', durationSeconds: 0 },
    { path: 'job://bash-1', durationSeconds: 1.5 },
    { path: 'job://bash-1', source: 'other' },
  ])('does not dispatch invalid monitor input %j', async (invalid) => {
    const { value, monitor } = context(true);

    await expect(
      runTool(monitorTool, invalid, value, 5),
    ).resolves.toMatchObject({
      status: 'error',
      type: 'invalid_input',
    });
    expect(monitor).not.toHaveBeenCalled();
  });

  it.each([1, 7200, 7201])(
    'passes the duration %s to its source, which owns the maximum',
    async (durationSeconds) => {
      const { value, monitor } = context(true);
      const request = { ...input, durationSeconds };

      await runTool(monitorTool, request, value, 5);
      expect(monitor.mock.calls[0]?.[1]).toEqual(request);
    },
  );

  it.each([
    [
      'invalid_path',
      'Supply a bare job://bash-N locator from this Chat, or the URL of one GitHub pull request, https://github.com/OWNER/REPO/pull/N.',
    ],
    [
      'invalid_duration',
      'A Bash job monitor takes a duration from 1 through 7200 seconds. A GitHub pull request monitor takes a duration from 1 through 604800 seconds.',
    ],
    [
      'not_found',
      'No matching background Bash job in this Chat, or GitHub pull request, is available.',
    ],
    ['job_settled', 'That Bash job has already settled.'],
    ['limit', 'This Chat already has eight active monitors.'],
    ['unavailable', 'A live capture baseline is unavailable.'],
    ['permission_denied', 'The monitor or its source is not permitted.'],
    ['source_changed', 'The source changed while Stead took a baseline.'],
  ] as const)('reports %s without watch metadata', async (state, message) => {
    const { value, admission } = context(true);

    admission.mockResolvedValue({ state });
    await expect(monitorTool.execute(value, input)).resolves.toEqual({
      status: 'error',
      type: state,
      message,
    });
  });

  it('tells a Run that a schedule started what to do instead', async () => {
    const { value } = context(true);
    await expect(
      monitorTool.execute(
        {
          ...value,
          attachMonitor: () =>
            Promise.resolve({ status: 'error', type: 'not_allowed' }),
        },
        input,
      ),
    ).resolves.toEqual({
      status: 'error',
      type: 'not_allowed',
      message:
        'A Run that a schedule started cannot watch anything. State in your reply what the owner can watch.',
    });
  });

  it('lets a read-only Run pass the monitor permission gate', async () => {
    const { value, monitor } = context(true);
    await expect(runTool(monitorTool, input, value, 5)).resolves.toMatchObject({
      status: 'error',
      type: 'job_settled',
    });
    expect(monitor.mock.calls[0]?.[1]).toEqual(input);
  });

  it('returns only the admitted watch identity and baseline', async () => {
    const { value, admission } = context(true);
    const at = new Date('2026-01-01T00:00:00Z');

    admission.mockResolvedValue({
      state: 'armed',
      source: 'job://bash-1',
      monitor: {
        id: 'watch',
        ownerUserId: 'owner',
        chatId: 'chat',
        jobId: 'internal-job',
        sourceKind: 'bash',
        source: 'job://bash-1',
        sourceKey: 'internal-job',
        staleReason: null,
        staleSince: null,
        state: 'active',
        createdAt: at,
        expiresAt: at,
        observedAt: at,
        observeAt: at,
        stdoutBaseline: 17,
        stderrBaseline: 31,
        stdoutObserved: 43,
        stderrObserved: 59,
        stdoutReported: 17,
        stderrReported: 31,
        stdoutTruncated: false,
        stderrTruncated: true,
        batchId: 'internal-batch',
        eligibleAt: at,
      },
    });
    await expect(monitorTool.execute(value, input)).resolves.toEqual({
      status: 'success',
      id: 'watch',
      source: 'job://bash-1',
      state: 'active',
      expiresAt: '2026-01-01T00:00:00.000Z',
      baseline: { stdout: 17, stderr: 31 },
    });
  });

  it('does not imply a watch exists when no source is available', async () => {
    const { value } = context(true);

    await expect(
      monitorTool.execute({ ...value, attachMonitor: undefined }, input),
    ).resolves.toEqual({
      status: 'error',
      type: 'unavailable',
      message: 'A live capture baseline is unavailable.',
    });
  });

  it('tells a missing GitHub token apart from an unavailable baseline', async () => {
    const { value } = context(true);

    await expect(
      monitorTool.execute(
        {
          ...value,
          attachMonitor: () =>
            Promise.resolve({
              status: 'error',
              type: 'unavailable',
              reason: 'no_credential',
            }),
        },
        { path: 'https://github.com/usestead/stead/pull/7' },
      ),
    ).resolves.toEqual({
      status: 'error',
      type: 'unavailable',
      message:
        'A GitHub pull request monitor needs a configured GitHub token, and this installation has none.',
    });
  });

  it('denies a read-only Run without a monitor permission group', async () => {
    const { value, monitor } = context(false);
    await expect(runTool(monitorTool, input, value, 5)).resolves.toMatchObject({
      status: 'error',
      type: 'permission_denied',
    });
    expect(monitor).not.toHaveBeenCalled();
  });
});
