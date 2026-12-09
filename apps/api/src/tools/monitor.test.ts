import { type ToolContext } from './types';
import { monitorTool } from './monitor';
import { runTool } from './runner';
import { compileToolPermissionMap } from './permissions';
import { bindOwnerRunner } from '../db/tenant-db.service';

const input = { path: 'job://bash-1', durationSeconds: 30 };

function context(allowed: boolean) {
  const monitor = vi
    .fn<NonNullable<ToolContext['bashJobs']>['monitor']>()
    .mockResolvedValue({ state: 'job_settled' });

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
    bashJobs: { run: vi.fn(), monitor, recheckJob: vi.fn() },
  };

  return { value, monitor };
}

describe('monitor tool admission', () => {
  it.each([
    { path: '' },
    { path: 'job://bash-1', durationSeconds: 0 },
    { path: 'job://bash-1', durationSeconds: 7201 },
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

  it.each([1, 7200])(
    'admits the duration bound %s',
    async (durationSeconds) => {
      const { value, monitor } = context(true);
      const request = { ...input, durationSeconds };

      await runTool(monitorTool, request, value, 5);
      expect(monitor.mock.calls[0]?.[1]).toEqual(request);
    },
  );

  it.each([
    ['invalid_path', 'Supply a bare job://bash-N locator from this Chat.'],
    [
      'invalid_duration',
      'Monitor duration must be from 1 through 7200 seconds.',
    ],
    ['not_found', 'No matching background Bash job is available in this Chat.'],
    ['job_settled', 'That Bash job has already settled.'],
    ['limit', 'This Chat already has eight active monitors.'],
    ['unavailable', 'A live capture baseline is unavailable.'],
    ['permission_denied', 'The monitor or its source is not permitted.'],
    ['source_changed', 'The source changed while Stead took a baseline.'],
  ] as const)('reports %s without watch metadata', async (state, message) => {
    const { value, monitor } = context(true);

    monitor.mockResolvedValue({ state });
    await expect(monitorTool.execute(value, input)).resolves.toEqual({
      status: 'error',
      type: state,
      message,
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
    const { value, monitor } = context(true);
    const at = new Date('2026-01-01T00:00:00Z');

    monitor.mockResolvedValue({
      state: 'armed',
      source: 'job://bash-1',
      monitor: {
        id: 'watch',
        ownerUserId: 'owner',
        chatId: 'chat',
        jobId: 'internal-job',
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

  it('does not imply a watch exists when the registry is unavailable', async () => {
    const { value } = context(true);

    await expect(
      monitorTool.execute({ ...value, bashJobs: undefined }, input),
    ).resolves.toEqual({
      status: 'error',
      type: 'unavailable',
      message: 'A live capture baseline is unavailable.',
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
