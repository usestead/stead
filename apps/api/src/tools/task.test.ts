import { bindOwnerRunner } from '../db/tenant-db.service';
import { compileToolPermissionMap } from './permissions/compile-permissions';
import { runTool } from './runner';
import { stopTool } from './stop';
import { taskTool, withoutNestedTask } from './task';
import { type TurnToolCandidate } from './turn-tool-catalog';
import { type ToolContext, type ToolResult } from './types';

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
    expect(await runTool(taskTool, TASK, context(), 5)).toEqual({
      status: 'error',
      type: 'executor_unavailable',
      message: 'This process cannot create a subagent.',
    });
  });

  it('passes trimmed arguments of the longest title to the service', async () => {
    const created = {
      status: 'success' as const,
      operation: 'task',
      path: 'chat://s',
    };

    const spawnSubagent = vi.fn(() => Promise.resolve(created));
    const title = 'x'.repeat(200);

    expect(
      await runTool(
        taskTool,
        { title: ` ${title} `, prompt: ' p ' },
        context({ spawnSubagent }),
        5,
      ),
    ).toMatchObject(created);
    expect(spawnSubagent).toHaveBeenCalledWith(expect.anything(), {
      title,
      prompt: 'p',
    });
  });
});

describe('what a task call reports', () => {
  it.each<[ToolResult, string | undefined]>([
    [{ status: 'success', path: 'chat://s' }, 'created subagent chat://s'],
    [{ status: 'success' }, undefined],
    [{ status: 'error', type: 'conflict', message: 'm' }, undefined],
  ])('renders %j as %s', (result, text) => {
    expect(taskTool.renderText?.(result)).toBe(text);
  });

  it('never invites a second call after an unknown outcome', () => {
    expect(taskTool).toMatchObject({
      id: 'task',
      stopsRunOnUnknownOutcome: true,
      unknownOutcomeMessage:
        'Stead cannot tell whether the subagent was created. Do not repeat this call.',
    });
  });
});

it('is offered to each Chat except a subagent', () => {
  const candidates: ReadonlyArray<TurnToolCandidate> = [
    { source: { type: 'code_owned' }, state: 'available', tool: taskTool },
    { source: { type: 'code_owned' }, state: 'available', tool: stopTool },
  ];

  expect(withoutNestedTask({ spawnedByRunId: null }, candidates)).toEqual(
    candidates,
  );
  expect(withoutNestedTask({ spawnedByRunId: 'run-1' }, candidates)).toEqual(
    candidates.slice(1),
  );
});
