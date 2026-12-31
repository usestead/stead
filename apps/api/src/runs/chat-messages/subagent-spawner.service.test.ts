import { Logger } from '@nestjs/common';
import { drizzle } from 'drizzle-orm/postgres-js';

import { ChatsRepository } from '../../chats/chats-repository';
import { SubagentsRepository } from '../../chats/subagents.repository';
import {
  type Chat,
  type ChatDelivery,
  type ChatModelSelection,
  type Run,
} from '../../db/schema';
import { type PermissionMode } from '../../db/schema/permission-mode';
import { type Db } from '../../db/tenant-db.service';
import { type InstanceConfigReader } from '../../instance-config/instance-config.service';
import { asDouble } from '../../testing/support';
import { type ToolContext, type ToolResult } from '../../tools/types';
import { NativeFilesRepository } from '../native-files-repository';
import { RunEventsRepository, RunsRepository } from '../runs-repository';
import { WriteChainsRepository } from '../write-chains-repository';
import * as runMode from './message-run-mode';
import { type MessageRunService } from './message-run.service';
import { SubagentSpawner } from './subagent-spawner.service';
import { taskRefusal } from './task-refusal';

const A = 'aaaaaaaa-0000-4000-8000-000000000001';
const TASK = { title: 'Check hosts', prompt: 'List each host that is down.' };
const deadlock = Object.assign(new Error('deadlock'), { code: '40P01' });

const selection: ChatModelSelection = {
  revision: 3,
  selector: '@main',
  effort: 'high',
};

const creator = asDouble<Chat>({
  id: A,
  ownerUserId: 'owner-1',
  title: 'Planner',
  archivedAt: null,
  spawnedByRunId: null,
  modelSelection: selection,
});

const source = asDouble<Run>({
  id: 'run-a',
  chatId: A,
  userId: 'owner-1',
  permissionMode: 'bypass',
  writeChainId: 'chain-1',
});

/** The state in which a spawn is accepted; each case changes one part of it. */
function setup(
  state: {
    settled?: ToolResult;
    creator?: Partial<Chat> | null;
    source?: Partial<Run> | null;
    live?: number;
    maxLive?: number | null;
    count?: number;
    charged?: number | null;
    maxWrites?: number | null;
    selector?: string;
    admits?: boolean;
    context?: Partial<ToolContext>;
  } = {},
) {
  const tx: Db = drizzle.mock();
  const order: Array<string> = [];
  const commit = vi.fn<() => Promise<void>>().mockResolvedValue();

  const step = <T>(name: string, value: T) => {
    order.push(name);

    return Promise.resolve(value);
  };

  vi.spyOn(ChatsRepository.prototype, 'lock').mockImplementation(() =>
    step(
      'chat',
      state.creator === null ? undefined : { ...creator, ...state.creator },
    ),
  );

  const begin = vi
    .spyOn(NativeFilesRepository.prototype, 'begin')
    .mockImplementation(() => step('admission', state.settled));

  vi.spyOn(RunsRepository.prototype, 'findById').mockImplementation(() =>
    step(
      'run',
      state.source === null ? undefined : { ...source, ...state.source },
    ),
  );
  vi.spyOn(ChatsRepository.prototype, 'findById').mockResolvedValue(creator);
  vi.spyOn(runMode, 'latestOwnerMode').mockResolvedValue('default');
  vi.spyOn(SubagentsRepository.prototype, 'countLive').mockResolvedValue(
    state.live ?? 0,
  );

  const create = vi
    .spyOn(SubagentsRepository.prototype, 'create')
    .mockImplementation((_creator, { id }) =>
      step(
        'create',
        asDouble<Chat>({ id, ownerUserId: 'owner-1', archivedAt: null }),
      ),
    );

  const admit = vi.fn<MessageRunService['admit']>(() =>
    step('send', {
      item: asDouble<ChatDelivery>({ id: 'item-1' }),
      startedRunId: 'run-b',
      delivery: state.admits === false ? undefined : 'started',
    }),
  );

  vi.spyOn(WriteChainsRepository.prototype, 'charge').mockImplementation(() =>
    step('charge', state.charged === null ? undefined : (state.charged ?? 1)),
  );

  const countChain = vi
    .spyOn(WriteChainsRepository.prototype, 'count')
    .mockImplementation(() => step('count', state.count ?? 1));

  const append = vi
    .spyOn(RunEventsRepository.prototype, 'append')
    .mockImplementation(() => step('result', asDouble({})));

  const log = vi
    .spyOn(Logger.prototype, 'error')
    .mockImplementation(() => undefined);

  const spawner = new SubagentSpawner(
    { admit },
    asDouble<InstanceConfigReader>({
      config: {
        defaults: { subagentSelector: state.selector ?? null },
        runs: {
          maxLiveSubagents: state.maxLive === undefined ? 8 : state.maxLive,
          maxWritesPerChain:
            state.maxWrites === undefined ? 100 : state.maxWrites,
        },
      },
    }),
  );

  const context: ToolContext = {
    userId: 'owner-1',
    chatId: A,
    runId: 'run-a',
    toolCallId: 'call-1',
    attemptId: 'attempt-1',
    nativeDeliverySequence: 7,
    permissionMode: 'default',
    configuredCredentials: [],
    ownerDb: {
      run: async (work) => {
        const value = await work(tx);
        await commit();

        return value;
      },
    },
    ...state.context,
  };

  return {
    order,
    commit,
    begin,
    create,
    admit,
    countChain,
    append,
    log,
    spawn: () => spawner.spawn(context, TASK),
  };
}

afterEach(() => vi.restoreAllMocks());

describe('SubagentSpawner.spawn', () => {
  it('locks the Chat before the Run, and records the result in the same transaction', async () => {
    const t = setup();
    const result = await t.spawn();

    const [, created] = t.create.mock.calls[0] ?? [];
    const path = `chat://${created?.id}`;
    expect(result).toEqual({
      status: 'success',
      operation: 'task',
      path,
      title: 'Check hosts',
    });
    expect(t.order).toEqual([
      'chat',
      'admission',
      'run',
      'create',
      'send',
      'charge',
      'count',
      'result',
    ]);
    expect(t.begin).toHaveBeenCalledWith({
      runId: 'run-a',
      userId: 'owner-1',
      fence: { bound: false },
      deliverySequence: 7,
      attemptId: 'attempt-1',
      toolCallId: 'call-1',
      operation: 'write',
      path,
    });
    expect(t.append).toHaveBeenCalledWith('run-a', 'native.result', {
      toolCallId: 'call-1',
      result,
    });
    expect(t.commit).toHaveBeenCalledOnce();
  });

  it('sends the prompt as a first message of the Run', async () => {
    const t = setup();
    await t.spawn();

    expect(t.admit.mock.calls[0]?.[1]).toMatchObject({
      kind: 'written',
      body: TASK.prompt,
      writeBack: false,
      sender: { id: A, title: 'Planner' },
      source: {
        id: 'run-a',
        permissionMode: 'default',
        writeChainId: 'chain-1',
      },
    });
  });

  it.each<[PermissionMode, PermissionMode | undefined, PermissionMode]>([
    ['bypass', 'default', 'default'],
    ['read-only', 'default', 'read-only'],
    ['bypass', undefined, 'bypass'],
  ])(
    'stores the lower mode of the Run (%s) and its worker (%s)',
    async (stored, worker, expected) => {
      const t = setup({
        source: { permissionMode: stored },
        context: { permissionMode: worker },
      });

      await t.spawn();

      expect(t.create.mock.calls[0]?.[1]).toMatchObject({
        title: 'Check hosts',
        spawnedByRunId: 'run-a',
        spawnedByToolCallId: 'call-1',
        spawnPermissionMode: expected,
      });
    },
  );

  it.each<[string, Parameters<typeof setup>[0], ChatModelSelection | null]>([
    [
      'the selection of the creator, without its hold',
      {
        creator: {
          modelSelection: {
            ...selection,
            hold: {
              selector: '@main',
              modelId: 'm2',
              effort: null,
              revertAt: '2026-12-31T00:00:00.000Z',
            },
          },
        },
      },
      { revision: 1, selector: '@main', effort: 'high' },
    ],
    [
      'the selector of the operator',
      { selector: '@task' },
      { revision: 1, selector: '@task', effort: null },
    ],
    ['none', { creator: { modelSelection: null } }, null],
  ])('starts with %s', async (_name, state, expected) => {
    const t = setup(state);
    await t.spawn();

    expect(t.create.mock.calls[0]?.[1].modelSelection).toEqual(expected);
  });

  it.each<[string, Parameters<typeof setup>[0], ToolResult]>([
    ['without a Run', { context: { runId: undefined } }, taskRefusal('no_run')],
    [
      'without a call',
      { context: { toolCallId: undefined } },
      taskRefusal('no_run'),
    ],
    ['in a deleted Chat', { creator: null }, taskRefusal('no_run')],
    ['for a Run that is gone', { source: null }, taskRefusal('no_run')],
    [
      'for a Run of another Chat',
      { source: { chatId: 'other' } },
      taskRefusal('no_run'),
    ],
    [
      'in a subagent',
      { creator: { spawnedByRunId: 'run-0' } },
      taskRefusal('nested'),
    ],
    [
      'in an archived Chat',
      { creator: { archivedAt: new Date(0) } },
      taskRefusal('archived'),
    ],
    ['at the live limit', { live: 8 }, taskRefusal('live_limit', 8)],
    ['when no Run can start', { admits: false }, taskRefusal('cannot_start')],
    [
      'when the chain takes no message',
      { charged: null, maxWrites: 4 },
      taskRefusal('limit_reached', 4),
    ],
    [
      'when the chain has no place for each answer',
      { live: 2, count: 8, maxWrites: 10 },
      taskRefusal('limit_reached', 10),
    ],
  ])('refuses %s and commits nothing', async (_name, state, refusal) => {
    const t = setup(state);

    expect(await t.spawn()).toEqual(refusal);
    expect(t.commit).not.toHaveBeenCalled();
    expect(t.append).not.toHaveBeenCalled();
  });

  it.each<[string, Parameters<typeof setup>[0]]>([
    ['one below the live limit', { live: 7 }],
    ['without a live limit', { live: 50, maxLive: null }],
    ['with exactly the places it needs', { live: 2, count: 7, maxWrites: 10 }],
  ])('spawns %s', async (_name, state) => {
    expect(await setup(state).spawn()).toMatchObject({ status: 'success' });
  });

  it('does not count the chain without a limit', async () => {
    const t = setup({ maxWrites: null, count: 1000 });

    expect(await t.spawn()).toMatchObject({ status: 'success' });
    expect(t.countChain).not.toHaveBeenCalled();
  });

  it('answers a repeated call with the recorded result', async () => {
    const settled: ToolResult = { status: 'success', path: 'chat://x' };
    const t = setup({ settled });

    expect(await t.spawn()).toBe(settled);
    expect(t.create).not.toHaveBeenCalled();
    expect(t.append).not.toHaveBeenCalled();
  });

  it('retries the whole transaction after a deadlock', async () => {
    const t = setup();
    t.create.mockRejectedValueOnce(deadlock);

    expect(await t.spawn()).toMatchObject({ status: 'success' });
    expect(t.commit).toHaveBeenCalledOnce();
  });

  it('reports a failure before the commit as safe to repeat, without its text', async () => {
    const t = setup();
    t.create.mockRejectedValue(new Error('row holds the prompt'));

    expect(await t.spawn()).toEqual(taskRefusal('not_created'));
    expect(t.log).toHaveBeenCalledOnce();
    expect(JSON.stringify(t.log.mock.calls)).toContain(
      'Could not create a subagent',
    );
    expect(JSON.stringify(t.log.mock.calls)).not.toContain('prompt');
  });

  it('throws a failed commit, whose outcome nobody knows', async () => {
    const t = setup();
    t.commit.mockRejectedValue(new Error('connection lost'));

    await expect(t.spawn()).rejects.toThrow('connection lost');
    expect(t.log).not.toHaveBeenCalled();
  });

  it('passes an error of the send on, and reports it as not created', async () => {
    const t = setup();
    t.admit.mockRejectedValue(new Error('queue is down'));

    expect(await t.spawn()).toEqual(taskRefusal('not_created'));
  });
});
