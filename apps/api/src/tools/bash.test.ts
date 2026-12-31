import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Logger } from '@nestjs/common';
import { asSchema } from 'ai';
import { drizzle } from 'drizzle-orm/postgres-js';
import { createClient, createRouterTransport } from '@connectrpc/connect';
import { create } from '@bufbuild/protobuf';
import {
  CreateJobFailureReason,
  CreateJobFailureSchema,
  CreateJobResponseSchema,
  JobSchema,
  JobService,
  JobState,
} from '@workspace/machine-protocol';
import { type BashResult } from '../jobs/bash-contract';
import { compileTestPermissionPolicy } from '../testing/tool-permission-policy';
import {
  type Db,
  bindOwnerRunner,
  type TenantRunner,
} from '../db/tenant-db.service';
import type { Chat, ChatJob, JsonSchemaDocument } from '../db/schema';
import { ChatsRepository } from '../chats/chats-repository';
import { ArtifactsRepository } from './artifacts/artifacts-repository';
import { NativeFilesRepository } from '../runs/native-files-repository';
import { resolveBoundExecutableTools } from '../runs/snapshot-tool-execution';
import { BashJobRegistry } from '../jobs/bash-job-registry';
import { ChatJobsRepository } from '../jobs/chat-jobs.repository';
import { BashJobRegistryRunStageService } from '../jobs/bash-job-registry-run-stage.service';
import { BUILT_IN_DEFAULTS } from '../instance-config/stead-config-defaults';
import { MachineConnector } from '../machines/machine-connector.service';
import { bashTool } from './bash';
import { toToolResult } from './bash-result';
import { runTool } from './runner';
import { toFlexibleSchema } from './schema-utils';
import { splitToolIntent } from './tool-intent';
import { composeTurnToolCatalog } from './turn-tool-catalog';
import { type ToolContext } from './types';

const testTenantDb: TenantRunner = {
  runAs: async <T>(_userId: string, callback: (tx: Db) => Promise<T>) =>
    callback(drizzle.mock()),
};

function testContext(): ToolContext {
  return {
    configuredCredentials: [],
    userId: 'owner',
    chatId: 'chat',
    runId: 'run',
    attemptId: 'attempt-1',
    toolCallId: 'call-1',
    localMachine: 'host-a',
    defaultMachine: 'host-a',
    permissionPolicy: compileTestPermissionPolicy(),
    jobSettings: { selector: 'test-model', permissionMode: 'default' },
    ownerDb: bindOwnerRunner(testTenantDb, 'owner'),
  };
}

function lockedChat(): Chat {
  return {
    workspacePin: null,
    id: 'chat',
    ownerUserId: 'owner',
    title: null,
    visibility: 'private',
    createdAt: new Date(0),
    updatedAt: new Date(0),
    archivedAt: null,
    projectId: null,
    skillCatalogBaseline: null,
    skillCatalogRebakedFrom: null,
    skillCatalogTold: null,
    workspaceRoot: null,
    workspaceExecutorId: null,
    workspaceGeneration: 0,
    workspaceTold: null,
    artifactSeq: 0,
    scheduleSeq: 0,
    mcpLoginNotices: {},
    queuePausedAt: null,
    workspaceToldAvailable: null,
    workspaceToldFrom: null,
    workspaceDetachReason: null,
    modelSelection: null,
  };
}

function runStage(tenantDb: TenantRunner): BashJobRegistryRunStageService {
  return new BashJobRegistryRunStageService(
    tenantDb,
    { config: BUILT_IN_DEFAULTS },
    { startOnSettlement: () => Promise.resolve(undefined) },
    { wakeForChatInTransaction: () => Promise.resolve(false) },
  );
}

describe('bash input validation', () => {
  it.each([
    {
      label: 'an unknown key',
      input: { command: 'printf never', extra: true },
    },
    {
      label: 'a non-string environment value',
      input: { command: 'printf never', env: { VALUE: 1 } },
    },
  ])('rejects $label before dispatch', async ({ input }) => {
    await expect(
      runTool(bashTool, input, testContext(), 5),
    ).resolves.toMatchObject({
      status: 'error',
      type: 'invalid_input',
    });
  });

  it.each([
    { command: 'printf never', monitor: true },
    { command: 'printf never', async: false, monitor: true },
  ])(
    'refuses an invalid monitored launch before dispatch: %j',
    async (input) => {
      const run = vi.fn();

      const context: ToolContext = {
        ...testContext(),
        bashJobs: { run, recheckJob: vi.fn() },
      };

      await expect(runTool(bashTool, input, context, 5)).resolves.toMatchObject(
        {
          status: 'error',
          type: 'invalid_input',
          message: 'monitor: true requires async: true.',
        },
      );
      expect(run).not.toHaveBeenCalled();
    },
  );

  it('refuses a watched job in a Run that a schedule started', async () => {
    const run = vi.fn();

    const context: ToolContext = {
      ...testContext(),
      bashJobs: { run, recheckJob: vi.fn() },
      jobSettings: {
        selector: 'm',
        permissionMode: 'default',
        origin: 'schedule',
      },
    };

    await expect(
      runTool(
        bashTool,
        { command: 'printf never', async: true, monitor: true },
        context,
        5,
      ),
    ).resolves.toMatchObject({
      status: 'error',
      type: 'not_allowed',
      message:
        'A Run that a schedule started cannot watch anything. Start the job without monitor: true.',
    });
    expect(run).not.toHaveBeenCalled();
  });
});

/** `bash` as one attempt declares it to the provider and binds it to run. */
async function boundBash() {
  const { admitted } = await composeTurnToolCatalog({
    allowedToolRules: ['bash'],
    callTimeoutSeconds: 5,
    candidates: [
      { source: { type: 'code_owned' }, state: 'available', tool: bashTool },
    ],
  });

  const [bound] = await resolveBoundExecutableTools(
    admitted.map(({ declaration }) => declaration),
  );

  return bound;
}

/** The SDK's own check of a model call against the declared schema. */
async function providerCall(
  inputSchema: JsonSchemaDocument,
  env: Readonly<Record<string, string | number>>,
) {
  const schema = toFlexibleSchema(inputSchema);

  if (schema === null) throw new Error('Expected a schema');

  return asSchema(schema).validate?.({
    i: 'Printing a variable',
    command: 'echo $DEMO_VAR',
    env,
  });
}

describe('bash environment additions', () => {
  it('declares env to the provider as a map of strings', async () => {
    const { declaration } = await boundBash();

    expect(declaration.inputSchema).toMatchObject({
      properties: {
        env: { type: 'object', additionalProperties: { type: 'string' } },
      },
      additionalProperties: false,
    });
  });

  it('refuses a provider call with a non-string value', async () => {
    const { declaration } = await boundBash();

    await expect(
      providerCall(declaration.inputSchema, { DEMO_VAR: 1 }),
    ).resolves.toMatchObject({ success: false });
  });

  it('passes an accepted provider call to the executor with its variables', async () => {
    const { declaration, executor } = await boundBash();
    const env = { DEMO_VAR: 'x', OTHER: 'y' };
    const parsed = await providerCall(declaration.inputSchema, env);

    if (parsed?.success !== true) throw new Error('Expected a valid call');

    const run = vi.fn().mockResolvedValue({ status: 'success' });

    await runTool(
      executor,
      splitToolIntent('bash', parsed.value).input,
      { ...testContext(), bashJobs: { run, recheckJob: vi.fn() } },
      5,
    );

    expect(run).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ name: 'host-a' }),
      expect.objectContaining({
        command: 'echo $DEMO_VAR',
        env,
      }),
    );
  });

  it.each([
    { target: 'the host', cwd: undefined },
    { target: 'another Machine', cwd: 'machine://host-b/srv' },
  ])(
    'refuses a managed base variable on $target by name before an attempt',
    async ({ cwd }) => {
      const run = vi.fn();

      await expect(
        runTool(
          bashTool,
          {
            command: 'printf never',
            cwd,
            env: { DEMO_VAR: 'x', PATH: '/tmp' },
          },
          { ...testContext(), bashJobs: { run, recheckJob: vi.fn() } },
          5,
        ),
      ).resolves.toEqual({
        status: 'error',
        type: 'unavailable',
        message:
          'Environment variable PATH cannot replace a managed base variable.',
      });
      expect(run).not.toHaveBeenCalled();
    },
  );

  it('refuses a command with NUL before an attempt', async () => {
    const run = vi.fn();

    await expect(
      runTool(
        bashTool,
        { command: 'printf never\0' },
        { ...testContext(), bashJobs: { run, recheckJob: vi.fn() } },
        5,
      ),
    ).resolves.toEqual({
      status: 'error',
      type: 'invalid_input',
      message: 'The command must not contain NUL. No process started.',
    });
    expect(run).not.toHaveBeenCalled();
  });
});

describe('bash daemon job dispatch', () => {
  beforeEach(() => {
    vi.spyOn(ChatsRepository.prototype, 'lock').mockResolvedValue(lockedChat());
  });
  afterEach(() => vi.restoreAllMocks());
  it('records a promoted Bash result after JobService dispatch', async () => {
    const row: ChatJob = {
      id: '00000000-0000-4000-8000-000000000010',
      chatId: 'chat',
      ownerUserId: 'owner',
      kind: 'bash',
      seq: 1,
      state: 'running',
      stoppedBy: null,
      runId: 'run',
      toolCallId: 'call-1',
      intent: 'Queueing the build',
      command: null,
      machineName: 'host-a',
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
      artifactReadable: false,
      settings: { selector: 'test-model', permissionMode: 'default' },
    };

    const sequence: Array<string> = [];

    const recordAttempt = vi
      .spyOn(NativeFilesRepository.prototype, 'begin')
      .mockImplementation(() => {
        sequence.push('native.attempt');

        return Promise.resolve(undefined);
      });

    const recordResult = vi
      .spyOn(NativeFilesRepository.prototype, 'recoverHostPromotion')
      .mockImplementation((input) => {
        sequence.push('native.result');

        return Promise.resolve({
          disposition: 'recovery_won',
          result: input.result,
        });
      });

    const requests: Array<unknown> = [];

    const rpc = createRouterTransport((router) => {
      router.service(JobService, {
        createJob(request) {
          sequence.push('CreateJob');
          requests.push(request);

          return create(CreateJobResponseSchema, {
            result: {
              case: 'job',
              value: create(JobSchema, {
                id: request.jobId,
                owner: request.owner,
                state: JobState.RUNNING,
              }),
            },
          });
        },
        async *watchJobs() {
          await new Promise<never>(() => undefined);
          yield* [];
        },
      });
    });

    const connector = new MachineConnector({
      machines: undefined,
      hubVersion: 'test',
      bindIdentity: () => Promise.resolve('match'),
    });

    const ended = new Promise<never>(() => undefined);
    vi.spyOn(connector, 'jobsClient').mockResolvedValue({
      client: createClient(JobService, rpc),
      callOptions: () => ({}),
      ended,
      instanceId: row.daemonInstanceId,
    });

    const reserveSeq = vi
      .spyOn(ArtifactsRepository.prototype, 'nextSeq')
      .mockResolvedValue(1);

    const insert = vi
      .spyOn(ChatJobsRepository.prototype, 'insert')
      .mockImplementation(() => {
        sequence.push('binding');

        return Promise.resolve(row);
      });

    vi.spyOn(
      ChatJobsRepository.prototype,
      'promoteToBackground',
    ).mockResolvedValue({ ...row, delivery: 'background' });

    const tenantDb = testTenantDb;

    const bashJobs = new BashJobRegistry(
      tenantDb,
      connector,
      { config: BUILT_IN_DEFAULTS },
      runStage(tenantDb),
    );

    await expect(
      runTool(
        bashTool,
        {
          command: 'printf queued',
          cwd: '/srv/work',
          env: { MODE: 'test' },
        },
        {
          ...testContext(),
          toolIntent: 'Queueing the build',
          bashJobs,
          bashBackgroundAfterSeconds: 0,
        },
        5,
      ),
    ).resolves.toMatchObject({
      status: 'success',
      backgrounded: true,
      job: 'job://bash-1',
      cause: 'time',
    });
    expect(requests).toEqual([
      expect.objectContaining({
        owner: 'owner',
        command: 'printf queued',
        cwd: '/srv/work',
        env: { MODE: 'test' },
      }),
    ]);
    expect(sequence).toEqual([
      'native.attempt',
      'binding',
      'CreateJob',
      'native.result',
    ]);
    expect(recordAttempt).toHaveBeenCalledWith(
      expect.objectContaining({
        runId: 'run',
        userId: 'owner',
        operation: 'bash',
        toolCallId: 'call-1',
      }),
    );
    expect(recordResult).toHaveBeenCalledOnce();
    expect(recordResult.mock.calls[0]?.[0].result).toMatchObject({
      status: 'success',
      backgrounded: true,
      cause: 'time',
    });
    expect(reserveSeq).toHaveBeenCalledOnce();
    expect(insert).toHaveBeenCalledWith(
      expect.objectContaining({
        machineName: 'host-a',
        intent: 'Queueing the build',
        command: 'printf queued',
      }),
    );
    expect(insert.mock.calls[0]?.[0].deadlineAt).toBeInstanceOf(Date);
    expect(requests[0]).toMatchObject({
      timeout: { seconds: BigInt(BUILT_IN_DEFAULTS.tools.jobs.maxSeconds) },
    });
  });
  it('records a known CreateJob refusal and removes its unstarted binding', async () => {
    const sequence: Array<string> = [];

    const rpc = createRouterTransport((router) => {
      router.service(JobService, {
        createJob() {
          sequence.push('CreateJob');

          return create(CreateJobResponseSchema, {
            result: {
              case: 'failure',
              value: create(CreateJobFailureSchema, {
                reason: CreateJobFailureReason.UNAVAILABLE,
                message: 'working directory is unavailable',
              }),
            },
          });
        },
      });
    });

    const connector = new MachineConnector({
      machines: undefined,
      hubVersion: 'test',
      bindIdentity: () => Promise.resolve('match'),
    });

    const ended = new Promise<never>(() => undefined);
    vi.spyOn(connector, 'jobsClient').mockResolvedValue({
      client: createClient(JobService, rpc),
      callOptions: () => ({}),
      ended,
      instanceId: '00000000-0000-4000-8000-000000000013',
    });
    vi.spyOn(ArtifactsRepository.prototype, 'nextSeq').mockResolvedValue(1);
    vi.spyOn(NativeFilesRepository.prototype, 'begin').mockImplementation(
      () => {
        sequence.push('native.attempt');

        return Promise.resolve(undefined);
      },
    );

    const insert = vi
      .spyOn(ChatJobsRepository.prototype, 'insert')
      .mockImplementation(() => {
        sequence.push('binding');

        return Promise.resolve({
          id: '00000000-0000-4000-8000-000000000010',
          chatId: 'chat',
          ownerUserId: 'owner',
          kind: 'bash',
          seq: 1,
          state: 'running',
          stoppedBy: null,
          runId: 'run',
          toolCallId: 'call-1',
          intent: null,
          command: null,
          machineName: 'host-a',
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
          artifactReadable: false,
          settings: {
            selector: 'test-model',
            permissionMode: 'default',
          },
        });
      });

    const deleteRunning = vi
      .spyOn(ChatJobsRepository.prototype, 'deleteRunning')
      .mockImplementation(() => {
        sequence.push('delete binding');

        return Promise.resolve();
      });

    const recordResult = vi
      .spyOn(NativeFilesRepository.prototype, 'recoverHostPromotion')
      .mockImplementation((input) => {
        sequence.push('native.result');

        return Promise.resolve({
          disposition: 'recovery_won',
          result: input.result,
        });
      });

    const context = testContext();

    const bashJobs = new BashJobRegistry(
      testTenantDb,
      connector,
      { config: BUILT_IN_DEFAULTS },
      runStage(testTenantDb),
    );

    await expect(
      runTool(
        bashTool,
        { command: 'printf never' },
        { ...context, bashJobs },
        5,
      ),
    ).resolves.toMatchObject({
      status: 'error',
      type: 'executor_unavailable',
      message: 'working directory is unavailable',
    });
    expect(sequence).toEqual([
      'native.attempt',
      'binding',
      'CreateJob',
      'delete binding',
      'native.result',
    ]);
    expect(insert).toHaveBeenCalledOnce();
    expect(deleteRunning).toHaveBeenCalledWith(
      'chat',
      'owner',
      '00000000-0000-4000-8000-000000000010',
    );
    expect(recordResult).toHaveBeenCalledOnce();
    expect(recordResult.mock.calls[0]?.[0].result).toMatchObject({
      status: 'error',
      type: 'executor_unavailable',
    });

    expect(sequence).not.toContain('outcome_unknown');
  });

  it('does not redispatch when the Bash attempt has no recorded result', async () => {
    const context = testContext();

    const prior = {
      status: 'error' as const,
      type: 'outcome_unknown' as const,
      message: 'A previous host command may have executed.',
    };

    vi.spyOn(NativeFilesRepository.prototype, 'begin').mockResolvedValue(prior);

    const connector = new MachineConnector({
      machines: undefined,
      hubVersion: 'test',
      bindIdentity: () => Promise.resolve('match'),
    });

    const createJob = vi.fn(() =>
      create(CreateJobResponseSchema, {
        result: {
          case: 'job',
          value: create(JobSchema, {
            id: '0123456789abcdef0123456789abcdef',
            owner: 'owner',
            state: JobState.RUNNING,
          }),
        },
      }),
    );

    const rpc = createRouterTransport((router) => {
      router.service(JobService, { createJob });
    });

    const client = createClient(JobService, rpc);
    const ended = new Promise<never>(() => undefined);

    const jobsClient = vi.spyOn(connector, 'jobsClient').mockResolvedValue({
      client,
      callOptions: () => ({}),
      ended,
      instanceId: '00000000-0000-4000-8000-000000000013',
    });

    const insert = vi.spyOn(ChatJobsRepository.prototype, 'insert');

    const deleteRunning = vi.spyOn(
      ChatJobsRepository.prototype,
      'deleteRunning',
    );

    const bashJobs = new BashJobRegistry(
      testTenantDb,
      connector,
      { config: BUILT_IN_DEFAULTS },
      runStage(testTenantDb),
    );

    await expect(
      runTool(
        bashTool,
        { command: 'printf never' },
        { ...context, bashJobs },
        5,
      ),
    ).resolves.toMatchObject({
      status: 'error',
      type: 'outcome_unknown',
    });
    expect(jobsClient).toHaveBeenCalledOnce();
    expect(createJob).not.toHaveBeenCalled();
    expect(insert).not.toHaveBeenCalled();
    expect(deleteRunning).not.toHaveBeenCalled();
  });
  it('fails closed without the admitted Run attempt', async () => {
    const context = testContext();

    const connector = new MachineConnector({
      machines: undefined,
      hubVersion: 'test',
      bindIdentity: () => Promise.resolve('match'),
    });

    const jobsClient = vi.spyOn(connector, 'jobsClient');

    const bashJobs = new BashJobRegistry(
      testTenantDb,
      connector,
      { config: BUILT_IN_DEFAULTS },
      runStage(testTenantDb),
    );

    await expect(
      bashTool.execute(
        { ...context, attemptId: undefined, bashJobs },
        { command: 'printf never' },
      ),
    ).resolves.toMatchObject({
      status: 'error',
      type: 'executor_unavailable',
    });
    expect(jobsClient).not.toHaveBeenCalled();
  });
});

describe('bash artifact file repair', () => {
  let temporaryRoot: string;

  beforeEach(async () => {
    temporaryRoot = await mkdtemp(join(tmpdir(), 'bash-repair-'));
    vi.stubEnv('TMPDIR', temporaryRoot);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    await rm(temporaryRoot, { recursive: true, force: true });
  });

  function repairContext(overrides: Partial<ToolContext> = {}) {
    const run = vi.fn(() => Promise.resolve({ status: 'success' as const }));

    const context: ToolContext = {
      ...testContext(),
      artifactHostFiles: true,
      bashJobs: { run, recheckJob: vi.fn() },
      ...overrides,
    };

    return { run, context };
  }

  it('runs the command when the artifact files cannot be reconciled', async () => {
    vi.spyOn(
      ArtifactsRepository.prototype,
      'listChatPartFiles',
    ).mockRejectedValue(new Error('the store is unavailable'));
    const warn = vi.spyOn(Logger.prototype, 'warn').mockReturnValue();
    const { run, context } = repairContext();

    await expect(
      bashTool.execute(context, { command: 'printf ready' }),
    ).resolves.toEqual({ status: 'success' });
    expect(run).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('Artifact file reconcile failed'),
    );
  });

  it('starts no command when the Run is cancelled during the reconcile', async () => {
    const controller = new AbortController();
    vi.spyOn(
      ArtifactsRepository.prototype,
      'listChatPartFiles',
    ).mockImplementation(() => {
      controller.abort();

      return Promise.resolve([]);
    });
    const { run, context } = repairContext({ abortSignal: controller.signal });

    await expect(
      bashTool.execute(context, { command: 'printf never' }),
    ).resolves.toMatchObject({ status: 'error', type: 'cancelled' });
    expect(run).not.toHaveBeenCalled();
  });

  it.each([
    {
      label: 'the Run keeps no host files',
      overrides: { artifactHostFiles: false },
      cwd: '/srv',
    },
    {
      label: 'the command runs on another Machine',
      overrides: {},
      cwd: 'machine://host-b/srv',
    },
  ])('reads no artifact when $label', async ({ overrides, cwd }) => {
    const list = vi.spyOn(ArtifactsRepository.prototype, 'listChatPartFiles');
    const { run, context } = repairContext(overrides);

    await bashTool.execute(context, { command: 'printf ready', cwd });

    expect(run).toHaveBeenCalledOnce();
    expect(list).not.toHaveBeenCalled();
  });
});

describe('bash result contract', () => {
  it.each([
    { truncated: true, note: '\n[output cut at the bound]' },
    { truncated: false, note: '' },
  ])(
    'maps timed-out output and truncation=$truncated into the error message',
    ({ truncated, note }) => {
      const result: BashResult = {
        status: 'error',
        type: 'timed_out',
        durationMs: 100,
        wallTimeMs: 100,
        stdout: 'partial stdout',
        stderr: 'partial stderr',
        truncated,
      };

      expect(toToolResult(result)).toEqual({
        status: 'error',
        type: 'timed_out',
        message: `timed out, 0.1 s\npartial stdout\n[stderr]\npartial stderr${note}`,
      });
    },
  );

  it('names no elapsed time for a timeout that never started a command', () => {
    const result: BashResult = {
      status: 'error',
      type: 'timed_out',
      durationMs: 300_000,
      stdout: '',
      stderr: '',
      truncated: false,
    };

    expect(toToolResult(result)).toEqual({
      status: 'error',
      type: 'timed_out',
      message: 'timed out\n(no output)',
    });
  });

  it('composes a failing command as the bash text shape with its elapsed time', () => {
    const result: BashResult = {
      status: 'error',
      exitCode: 1,
      stdout: '',
      stderr: '',
      truncated: false,
      wallTimeMs: 2460,
    };

    expect(toToolResult(result)).toEqual({
      status: 'error',
      type: 'command_failed',
      message: 'exit 1, 2.5 s\n(no output)',
    });
  });

  it('drops the constant operation fields and keeps the wall time on success', () => {
    const result: BashResult = {
      status: 'success',
      exitCode: 0,
      stdout: 'out\n',
      stderr: '',
      truncated: false,
      wallTimeMs: 1240,
    };

    expect(toToolResult(result)).toStrictEqual({
      status: 'success',
      exitCode: 0,
      stdout: 'out\n',
      stderr: '',
      wallTimeMs: 1240,
    });
  });

  it('marks the executor cut with cut, not with the cap flag', () => {
    const result: BashResult = {
      status: 'success',
      exitCode: 0,
      stdout: 'prefix',
      stderr: '',
      truncated: true,
      wallTimeMs: 1240,
    };

    expect(toToolResult(result)).toStrictEqual({
      status: 'success',
      exitCode: 0,
      stdout: 'prefix',
      stderr: '',
      cut: true,
      wallTimeMs: 1240,
    });
  });

  it('omits the wall time a result never measured', () => {
    const result: BashResult = {
      status: 'success',
      exitCode: 0,
      stdout: 'out\n',
      stderr: '',
      truncated: false,
    };

    expect(toToolResult(result)).toStrictEqual({
      status: 'success',
      exitCode: 0,
      stdout: 'out\n',
      stderr: '',
    });
  });
});
