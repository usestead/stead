import { bindOwnerRunner } from '../db/tenant-db.service';
import { compileToolPermissionMap } from './permissions/compile-permissions';
import { runTool } from './runner';
import { taskTool, withoutNestedTask } from './task';
import { type TurnToolCandidate } from './turn-tool-catalog';
import { type ToolContext } from './types';

const TASK = { title: 'Check hosts', prompt: 'List each host that is down.' };

const context = (over: Partial<ToolContext> = {}): ToolContext => ({
  configuredCredentials: [],
  userId: 'owner',
  chatId: 'chat',
  ownerDb: bindOwnerRunner(
    { runAs: () => Promise.reject(new Error('unused')) },
    'owner',
  ),
  permissionPolicy: compileToolPermissionMap({ task: { allow: true } }, 'p'),
  ...over,
});

describe('task admission', () => {
  it('is refused in a read-only Run before a spawn', async () => {
    const spawnSubagent = vi.fn();

    expect(
      await runTool(
        taskTool,
        TASK,
        context({ permissionMode: 'read-only', spawnSubagent }),
        5,
      ),
    ).toMatchObject({ status: 'error', type: 'permission_denied' });
    expect(spawnSubagent).not.toHaveBeenCalled();
  });

  it.each([
    { title: 'Check hosts', prompt: '  ' },
    { title: '', prompt: 'x' },
    { title: 'x'.repeat(201), prompt: 'x' },
  ])('refuses invalid arguments', async (input) => {
    const spawnSubagent = vi.fn();

    expect(
      await runTool(taskTool, input, context({ spawnSubagent }), 5),
    ).toMatchObject({ status: 'error', type: 'invalid_input' });
    expect(spawnSubagent).not.toHaveBeenCalled();
  });

  it('fails closed in a process without the spawn service', async () => {
    expect(await runTool(taskTool, TASK, context(), 5)).toMatchObject({
      type: 'executor_unavailable',
    });
  });
});

it('is offered to each Chat except a subagent', () => {
  const candidates: ReadonlyArray<TurnToolCandidate> = [
    { source: { type: 'code_owned' }, state: 'available', tool: taskTool },
  ];

  expect(withoutNestedTask({ spawnedByRunId: null }, candidates)).toEqual(
    candidates,
  );
  expect(withoutNestedTask({ spawnedByRunId: 'run-1' }, candidates)).toEqual(
    [],
  );
});
