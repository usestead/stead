import {
  create,
  EntryKind,
  FindPathsResponseSchema,
  PathWalkStop,
  type FindPathsResponse,
} from '@workspace/machine-protocol';
import { describe, expect, it, vi } from 'vitest';
import { createWorkspaceRootCell } from '../../machines/workspace-path';
import { localMachineConnector } from '../../testing/local-machine';
import { globTool } from './glob-tool';
import { runTool } from '../runner';
import { compileToolPermissionMap } from '../permissions/compile-permissions';
import { buildToolPermissionPolicy } from '../permissions/policy-provider';
import type { ToolPermissionMap } from '../permissions/types';
import { toolRegistry } from '../registry';
import type { ToolContext } from '../types';

const ALLOW: ToolPermissionMap = {
  glob: { allow: true },
  read: { allow: true },
};

function fixture(policy: ToolPermissionMap = ALLOW): ToolContext {
  return {
    userId: 'owner',
    chatId: 'chat',
    configuredCredentials: [],
    ownerDb: { run: () => Promise.reject(new Error('no database available')) },
    defaultMachine: 'host-a',
    machines: localMachineConnector(),
    workspaceRoot: createWorkspaceRootCell('machine://host-a/repo'),
    permissionPolicy: compileToolPermissionMap(policy, 'glob-test'),
  };
}

function match(
  components: Array<string>,
  kind = EntryKind.FILE,
): FindPathsResponse {
  return create(FindPathsResponseSchema, {
    event: { case: 'match', value: { components, kind } },
  });
}

function end(
  entriesExamined: number,
  stop = PathWalkStop.COMPLETE,
): FindPathsResponse {
  return create(FindPathsResponseSchema, {
    event: { case: 'end', value: { entriesExamined, stop } },
  });
}

async function* frames(
  events: ReadonlyArray<FindPathsResponse>,
  fail = false,
): AsyncGenerator<FindPathsResponse> {
  await Promise.resolve();

  for (const event of events) yield event;

  if (fail) throw new Error('test transport error');
}

function wire(ctx: ToolContext) {
  if (ctx.machines === undefined)
    throw new Error('expected a Machine connector');

  return vi.spyOn(ctx.machines, 'findPaths');
}

describe('glob', () => {
  it('uses the SDK declaration and admits scoped clauses without widening the SDK', async () => {
    expect(toolRegistry().get('glob')).toBe(globTool);
    expect(globTool.classification).toBe('read_only');
    await expect(
      buildToolPermissionPolicy({
        glob: { allow: [{ field: 'scopes', regex: '^machine://' }] },
      }),
    ).resolves.toBeDefined();
  });

  it('checks every normalized root before dispatch', async () => {
    const ctx = fixture({
      glob: { allow: true, reject: [{ field: 'scopes', literal: '/private' }] },
      read: { allow: true },
    });

    const stream = wire(ctx);

    const result = await runTool(
      globTool,
      { scopes: ['public', 'nested/../../private'], pattern: '**' },
      ctx,
      10,
    );

    expect(result).toMatchObject({
      status: 'error',
      type: 'permission_denied',
    });
    expect(stream).not.toHaveBeenCalled();
  });

  it('uses the same permission identity for a directory with or without a trailing slash', async () => {
    const ctx = fixture({
      glob: {
        allow: true,
        reject: [{ field: 'scopes', literal: 'machine://host-a/repo/private' }],
      },
    });

    const stream = wire(ctx);
    expect(
      await runTool(globTool, { scopes: ['private/'], pattern: '**' }, ctx, 10),
    ).toMatchObject({
      status: 'error',
      type: 'permission_denied',
    });
    expect(stream).not.toHaveBeenCalled();
  });

  it('does not inherit scope authority from read or grep', async () => {
    const ctx = fixture({ read: { allow: true }, grep: { allow: true } });
    const stream = wire(ctx);
    expect(await runTool(globTool, { pattern: '**' }, ctx, 10)).toMatchObject({
      status: 'error',
      type: 'permission_denied',
    });
    expect(stream).not.toHaveBeenCalled();
  });

  it.each([
    { pattern: 'a/%2F/b' },
    { pattern: '%2E%2E' },
    { pattern: '**', cursor: 'next' },
    { pattern: '**', scopes: ['kb://test/notes'] },
    { pattern: '**', scopes: ['machine://host-a/repo:L1'] },
  ])('refuses invalid arguments before a walk: %j', async (input) => {
    const ctx = fixture();
    const stream = wire(ctx);
    expect(await runTool(globTool, input, ctx, 10)).toMatchObject({
      status: 'error',
      type: 'invalid_input',
    });
    expect(stream).not.toHaveBeenCalled();
  });

  it('retains only readable distinct locators and spends work even for no matches', async () => {
    const ctx = fixture({
      glob: { allow: true },
      read: { allow: true, reject: [{ field: 'path', literal: '/secret' }] },
    });

    const stream = wire(ctx)
      .mockImplementationOnce(() => frames([end(42)]))
      .mockImplementationOnce(() =>
        frames([
          match(['secret']),
          match(['%2e%2e']),
          match(['test:raw']),
          match([String.raw`slash\name`], EntryKind.DIRECTORY),
          end(6),
        ]),
      )
      .mockImplementationOnce(() => frames([match(['%2e%2e']), end(1)]));

    const result = await globTool.execute(ctx, {
      scopes: ['no-matches', 'results', 'results'],
      pattern: '**',
    });

    expect(stream.mock.calls.map((call) => call[1].entryBudget)).toEqual([
      50_000, 49_958, 49_952,
    ]);
    expect(result).toMatchObject({
      complete: true,
      lines: [
        'file machine://host-a/repo/results/%252e%252e',
        'file machine://host-a/repo/results/test%3Araw',
        'directory machine://host-a/repo/results/slash%5Cname',
      ],
    });
    expect(JSON.stringify(result)).not.toContain('secret');
  });

  it.each([
    { events: [match(['first'])], fail: false },
    { events: [match(['first']), end(2), match(['late'])], fail: false },
    { events: [match(['first']), end(0)], fail: false },
    { events: [match(['first']), end(2)], fail: true },
    { events: [match(['first']), match(['..', 'outside'])], fail: false },
  ])(
    'never marks an invalid or broken stream complete',
    async ({ events, fail }) => {
      const ctx = fixture();
      const stream = wire(ctx).mockImplementation(() => frames(events, fail));

      const result = await globTool.execute(ctx, {
        scopes: ['a', 'b'],
        pattern: '**',
      });

      expect(result).toMatchObject({
        complete: false,
        stop: 'machine_failure',
        lines: ['file machine://host-a/repo/a/first'],
      });
      expect(stream).toHaveBeenCalledTimes(1);
    },
  );

  it('keeps already admitted matches when the shared walk deadline expires', async () => {
    const ctx = fixture();

    const stream = wire(ctx).mockImplementation(async function* () {
      await Promise.resolve();
      yield match(['first']);
      vi.setSystemTime(Date.now() + 6000);
      yield match(['late']);
    });

    vi.useFakeTimers({ toFake: ['Date'] });

    try {
      const result = await globTool.execute(ctx, {
        scopes: ['a', 'b'],
        pattern: '**',
      });

      expect(result).toMatchObject({
        complete: false,
        stop: 'deadline',
        lines: ['file machine://host-a/repo/a/first'],
      });
      expect(stream).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('charges only distinct admitted locators against the result byte bound', async () => {
    const line = 'file machine://host-a/repo/ok';

    const ctx = {
      ...fixture({
        glob: { allow: true },
        read: { allow: true, reject: [{ field: 'path', literal: '/secret' }] },
      }),
      artifactMaxBytes: Buffer.byteLength(line),
    };

    const stream = wire(ctx).mockImplementationOnce(() =>
      frames([match(['secret']), match(['ok']), match(['ok']), end(3)]),
    );

    expect(await globTool.execute(ctx, { pattern: '**' })).toMatchObject({
      complete: true,
      lines: [line],
    });
    stream.mockImplementationOnce(() =>
      frames([match(['ok']), match(['z']), end(2)]),
    );
    expect(await globTool.execute(ctx, { pattern: '**' })).toMatchObject({
      complete: false,
      stop: 'result_bound',
      lines: [line],
    });
  });

  it('keeps the longest fitting prefix without skipping a long entry', async () => {
    const ctx = fixture();
    const prefix = 'x'.repeat(240);

    const longPaths = Array.from({ length: 5 }, (_, index) => [
      `a${String(index)}`,
      ...Array.from({ length: 15 }, () => prefix),
    ]);

    wire(ctx).mockImplementation(() =>
      frames([...longPaths.map((parts) => match(parts)), match(['z']), end(6)]),
    );
    expect(
      await globTool.execute(ctx, { pattern: '**', limit: 20 }),
    ).toMatchObject({
      complete: true,
      lines: longPaths
        .slice(0, 4)
        .map((parts) => `file machine://host-a/repo/${parts.join('/')}`),
      omitted: 2,
    });
  });

  it('does not claim absence on an empty partial walk or promise an unreadable artifact', async () => {
    const ctx = fixture();

    const stream = wire(ctx).mockImplementationOnce(() =>
      frames([end(50_000, PathWalkStop.ENTRY_BOUND)]),
    );

    const partial = await globTool.execute(ctx, { pattern: '**' });
    expect(globTool.renderText?.(partial)).toContain(
      '[walk incomplete: entry_bound',
    );
    expect(globTool.renderText?.(partial)).not.toContain('No matching');

    stream.mockImplementationOnce(() =>
      frames([match(['a']), match(['b']), end(2)]),
    );
    const spill = await globTool.execute(ctx, { pattern: '**', limit: 1 });
    expect(spill).toMatchObject({ complete: true, omitted: 1 });
    expect(spill).not.toHaveProperty('artifact');
    expect(globTool.renderText?.(spill)).toBe(
      'file machine://host-a/repo/a\n[left out: 1 paths; full result not stored]',
    );
  });
});
