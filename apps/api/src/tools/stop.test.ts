import { drizzle } from 'drizzle-orm/postgres-js';

import {
  SubagentsRepository,
  type SubagentState,
} from '../chats/subagents.repository';
import { type ChatJob } from '../db/schema';
import { ChatJobsRepository } from '../jobs/chat-jobs.repository';
import * as runControl from '../runs/run-control';
import { asDouble } from '../testing/support';
import { compileToolPermissionMap } from './permissions/compile-permissions';
import { runTool } from './runner';
import { stopTool } from './stop';
import { type ToolContext } from './types';
import {
  bindOwnerRunner,
  type Db,
  type TenantRunner,
} from '../db/tenant-db.service';

const unreachableDb: TenantRunner = {
  runAs: () => {
    throw new Error('The database must not be reached');
  },
};

function context(over: Partial<ToolContext> = {}): ToolContext {
  return {
    configuredCredentials: [],
    userId: 'owner',
    chatId: 'chat',
    localMachine: 'host-a',
    defaultMachine: 'host-a',
    ownerDb: bindOwnerRunner(unreachableDb, 'owner'),
    permissionPolicy: compileToolPermissionMap({ stop: { allow: true } }, 'p'),
    ...over,
  };
}

const input = { jobs: ['job://bash-4'] };

describe('stop admission', () => {
  it('fails closed before any database read without a local Machine', async () => {
    const result = await runTool(
      stopTool,
      input,
      context({ localMachine: undefined }),
      5,
    );

    expect(result).toEqual({
      status: 'error',
      type: 'executor_unavailable',
      message:
        'No local Machine is configured: set machines.local to the Machine ' +
        'this process hosts before a job can be stopped in process.',
    });
  });

  it('refuses a malformed later locator before any database read', async () => {
    const result = await runTool(
      stopTool,
      { jobs: ['job://bash-4', 'job://bash-5/stdout'] },
      context(),
      5,
    );

    expect(result).toMatchObject({ status: 'error', type: 'invalid_input' });
  });

  it('needs its own permission group', async () => {
    const result = await runTool(
      stopTool,
      input,
      context({ permissionPolicy: compileToolPermissionMap({}, 'p') }),
      5,
    );

    expect(result).toMatchObject({
      status: 'error',
      type: 'permission_denied',
    });
  });

  it('is refused in a read-only Run before any read or write', async () => {
    const result = await runTool(
      stopTool,
      input,
      context({ permissionMode: 'read-only' }),
      5,
    );

    expect(result).toMatchObject({
      status: 'error',
      type: 'permission_denied',
    });
  });

  it('matches each entry as lower-case text against a reject clause', async () => {
    const result = await runTool(
      stopTool,
      { jobs: ['JOB://bash-4'] },
      context({
        permissionPolicy: compileToolPermissionMap(
          {
            stop: {
              allow: true,
              reject: [{ allFields: true, regex: '^job://bash-4$' }],
            },
          },
          'p',
        ),
      }),
      5,
    );

    expect(result).toMatchObject({
      status: 'error',
      type: 'permission_denied',
    });
  });

  it.each([[[]], [Array.from({ length: 17 }, (_, i) => `job://bash-${i}`)]])(
    'accepts only 1 to 16 locators',
    async (jobs) => {
      await expect(
        runTool(stopTool, { jobs }, context(), 5),
      ).resolves.toMatchObject({ status: 'error', type: 'invalid_input' });
    },
  );
});

const SUBAGENT = '0190f5e2-7c1a-4b3e-9d4f-2a6b8c0d1e2f';

const job = (over: Partial<ChatJob> = {}) =>
  asDouble<ChatJob>({
    id: 'job-4',
    kind: 'bash',
    seq: 4,
    chatId: 'chat',
    ownerUserId: 'owner',
    state: 'running',
    stoppedBy: null,
    ...over,
  });

const subagent = (
  status: SubagentState['run']['status'],
  over: Partial<SubagentState['run']> = {},
): SubagentState => ({
  chatId: SUBAGENT,
  title: 'Check hosts',
  createdAt: new Date(0),
  run: { id: 'run-1', status, startedByOwner: false, ...over },
});

/** The rows each read finds; the last one repeats. */
function store(rows: {
  jobs?: ReadonlyArray<ChatJob | undefined>;
  subagents?: ReadonlyArray<SubagentState | undefined>;
}) {
  const next = <T>(values: ReadonlyArray<T> = []) => {
    let index = 0;

    return () => {
      const value = values[Math.min(index, values.length - 1)];
      index += 1;

      return value;
    };
  };

  const nextJob = next(rows.jobs);
  const nextSubagent = next(rows.subagents);
  vi.spyOn(ChatJobsRepository.prototype, 'findByLocator').mockImplementation(
    () => Promise.resolve(nextJob()),
  );
  vi.spyOn(ChatJobsRepository.prototype, 'findById').mockImplementation(() =>
    Promise.resolve(nextJob()),
  );

  const requestStop = vi
    .spyOn(ChatJobsRepository.prototype, 'requestStop')
    .mockResolvedValue(job());

  const list = vi
    .spyOn(SubagentsRepository.prototype, 'list')
    .mockImplementation(() => {
      const row = nextSubagent();

      return Promise.resolve(row === undefined ? [] : [row]);
    });

  const notify = vi
    .spyOn(runControl, 'notifyRunControl')
    .mockResolvedValue(undefined);

  const cancelRun = vi.fn(() =>
    Promise.resolve({ requested: undefined, current: undefined }),
  );

  const recheckJob = vi.fn(() => Promise.resolve());

  const tx: Db = drizzle.mock();

  const stop = (jobs: Array<string>, over: Partial<ToolContext> = {}) =>
    Promise.resolve(
      stopTool.execute(
        context({
          ownerDb: { run: (work) => work(tx) },
          bashJobs: { run: vi.fn(), recheckJob },
          cancelRun,
          ...over,
        }),
        { jobs },
      ),
    );

  return { stop, requestStop, list, notify, cancelRun, recheckJob };
}

describe('stop', () => {
  let elapsed: number;

  // Each look at the clock costs one second, so a wait ends after a few reads.
  beforeEach(() => {
    elapsed = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => (elapsed += 1000));
  });

  afterEach(() => vi.restoreAllMocks());

  it('requests the stop of a running job and reports how it ended', async () => {
    const t = store({
      jobs: [job(), job({ state: 'cancelled', stoppedBy: 'assistant' })],
    });

    expect(await t.stop(['job://bash-4'])).toEqual({
      status: 'success',
      jobs: [
        { job: 'job://bash-4', state: 'cancelled', stopped_by: 'assistant' },
      ],
    });
    expect(t.requestStop).toHaveBeenCalledWith(
      'chat',
      'owner',
      'job-4',
      'assistant',
    );
    expect(t.notify).toHaveBeenCalledWith(expect.anything(), {
      kind: 'job-stop',
      chatId: 'chat',
      jobId: 'job-4',
      ownerUserId: 'owner',
    });
    expect(t.recheckJob).toHaveBeenCalledOnce();
  });

  it('keeps the state of a settled job and requests nothing', async () => {
    const t = store({ jobs: [job({ state: 'succeeded' })] });

    expect(await t.stop(['job://bash-4'])).toEqual({
      status: 'success',
      jobs: [{ job: 'job://bash-4', state: 'succeeded' }],
    });
    expect(t.requestStop).not.toHaveBeenCalled();
    expect(t.recheckJob).not.toHaveBeenCalled();
  });

  it('signals nobody for a job that another call already stopped', async () => {
    const t = store({ jobs: [job(), job({ state: 'cancelled' })] });
    t.requestStop.mockResolvedValue(undefined);
    await t.stop(['job://bash-4']);

    expect(t.notify).not.toHaveBeenCalled();
  });

  it('reports a job as running when the wait of 5 seconds ends', async () => {
    const t = store({ jobs: [job()] });

    expect(await t.stop(['job://bash-4'])).toEqual({
      status: 'success',
      jobs: [{ job: 'job://bash-4', state: 'running' }],
    });
    expect(elapsed).toBeGreaterThanOrEqual(6000);
  });

  it('keeps the last known row of a job that disappears', async () => {
    const t = store({ jobs: [job(), undefined] });

    expect(await t.stop(['job://bash-4'])).toMatchObject({
      jobs: [{ state: 'running' }],
    });
  });

  it('requests the cancellation of a live subagent and reports its end', async () => {
    const t = store({
      subagents: [subagent('running_model'), subagent('cancelled')],
    });

    expect(await t.stop([`chat://${SUBAGENT}`])).toEqual({
      status: 'success',
      jobs: [],
      subagents: [{ subagent: `chat://${SUBAGENT}`, state: 'cancelled' }],
    });
    expect(t.cancelRun).toHaveBeenCalledExactlyOnceWith(expect.anything(), {
      runId: 'run-1',
      userId: 'owner',
    });
    expect(t.list).toHaveBeenCalledWith('chat', 'owner', SUBAGENT);
  });

  it('does not follow a subagent into its next Run', async () => {
    const t = store({
      subagents: [subagent('queued'), subagent('completed', { id: 'run-2' })],
    });

    expect(await t.stop([`chat://${SUBAGENT}`])).toMatchObject({
      subagents: [{ state: 'running' }],
    });
  });

  it('leaves the Run of the owner and does not wait for it', async () => {
    const t = store({
      subagents: [subagent('running_model', { startedByOwner: true })],
    });

    expect(await t.stop([`chat://${SUBAGENT}`])).toEqual({
      status: 'success',
      jobs: [],
      subagents: [
        {
          subagent: `chat://${SUBAGENT}`,
          state: 'running',
          owner_at_work: true,
        },
      ],
    });
    expect(t.cancelRun).not.toHaveBeenCalled();
    expect(t.list).toHaveBeenCalledOnce();
  });

  it('reports an idle subagent without a request', async () => {
    const t = store({
      subagents: [subagent('failed', { startedByOwner: true })],
    });

    expect(await t.stop([`chat://${SUBAGENT}`])).toEqual({
      status: 'success',
      jobs: [],
      subagents: [{ subagent: `chat://${SUBAGENT}`, state: 'failed' }],
    });
    expect(t.cancelRun).not.toHaveBeenCalled();
  });

  it.each([
    ['job', { jobs: [undefined], subagents: [subagent('queued')] }],
    ['subagent', { jobs: [job()], subagents: [undefined] }],
  ])('stops nothing when one %s is unknown', async (_name, rows) => {
    const t = store(rows);

    expect(await t.stop(['job://bash-4', `chat://${SUBAGENT}`])).toEqual({
      status: 'error',
      type: 'not_found',
      message: 'A job or a subagent of this call does not exist in this Chat.',
    });
    expect(t.requestStop).not.toHaveBeenCalled();
    expect(t.cancelRun).not.toHaveBeenCalled();
  });

  it('needs no local Machine for a subagent, and one for a job', async () => {
    const t = store({ jobs: [job()], subagents: [subagent('completed')] });
    const elsewhere = { localMachine: undefined };

    expect(await t.stop([`chat://${SUBAGENT}`], elsewhere)).toMatchObject({
      status: 'success',
    });
    expect(
      await t.stop([`chat://${SUBAGENT}`, 'job://bash-4'], elsewhere),
    ).toMatchObject({ type: 'executor_unavailable' });
  });

  it('fails closed for a subagent in a process without the Run services', async () => {
    const t = store({ jobs: [job({ state: 'failed' })] });
    const without = { cancelRun: undefined };

    expect(await t.stop([`chat://${SUBAGENT}`], without)).toEqual({
      status: 'error',
      type: 'executor_unavailable',
      message: 'This process cannot stop a subagent.',
    });
    expect(await t.stop(['job://bash-4'], without)).toMatchObject({
      status: 'success',
    });
  });

  it.each([
    'chat://',
    `chat://${SUBAGENT}/3`,
    `chat://${SUBAGENT}:L1-5`,
    'chat://not-a-uuid',
    'job://bash-5/stdout',
    'kb://notes',
  ])('refuses %s and names both forms', async (locator) => {
    const t = store({});

    expect(await t.stop([locator])).toEqual({
      status: 'error',
      type: 'invalid_input',
      message:
        'Each entry of jobs must be a job locator such as job://bash-4, or ' +
        'the locator of a subagent such as chat://<uuid>.',
    });
  });
});
