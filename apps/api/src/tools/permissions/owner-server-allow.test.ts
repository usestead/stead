import { describe, expect, it } from 'vitest';

import { bindOwnerRunner } from '../../db/tenant-db.service';
import { type Tool, type ToolContext } from '../types';
import { admitCall } from './admit-call';
import { compileToolPermissionMap } from './compile-permissions';
import { type PermissionMode } from '../../db/schema/permission-mode';
import { type ToolPermissionMap } from './types';

const DECLARED = 'mcp__docs__fetch';

/** A tool of a remote MCP server; `ownerServer` marks the executor of a declared one. */
function mcpTool(id: string, ownerServer: boolean): Tool {
  return {
    id,
    description: 'Fetch a page.',
    classification: 'unverified',
    inputSchema: {
      type: 'object',
      properties: { url: { type: 'string' } },
    },
    ...(ownerServer && { admission: { ownerServer: true } }),
    execute: () => ({ status: 'success', value: 'fetched' }),
  };
}

function context(
  map: ToolPermissionMap,
  allowCalls: boolean,
  permissionMode: PermissionMode = 'default',
): ToolContext {
  return {
    configuredCredentials: [],
    userId: 'owner',
    chatId: 'chat',
    ownerDb: bindOwnerRunner(
      { runAs: () => Promise.reject(new Error('unused')) },
      'owner',
    ),
    permissionPolicy: compileToolPermissionMap(map, 'policy', allowCalls),
    permissionMode,
  };
}

async function decide(
  tool: Tool,
  map: ToolPermissionMap,
  allowCalls: boolean,
  mode?: PermissionMode,
) {
  const admission = await admitCall(
    tool,
    { url: 'https://docs.example/a' },
    context(map, allowCalls, mode),
  );

  return admission.kind === 'decided' ? admission.decision : admission;
}

describe('the owner-server switch (add-owner-mcp-oauth D9)', () => {
  it('allows a declared tool with no group in default mode', async () => {
    await expect(decide(mcpTool(DECLARED, true), {}, true)).resolves.toEqual({
      policyId: 'policy',
      decision: 'allow',
      reason: 'owner_server_allow',
      reference: null,
    });
  });

  it('rejects a declared tool with no group while the switch is off', async () => {
    await expect(
      decide(mcpTool(DECLARED, true), {}, false),
    ).resolves.toMatchObject({ decision: 'reject', reason: 'no_allow' });
  });

  it('lets a matching reject clause of the group govern', async () => {
    const map: ToolPermissionMap = {
      [DECLARED]: {
        allow: true,
        reject: [{ field: 'url', literal: 'docs.example' }],
      },
    };

    await expect(
      decide(mcpTool(DECLARED, true), map, true),
    ).resolves.toMatchObject({ decision: 'reject', reason: 'explicit_reject' });
  });

  it('leaves no implicit allow beside a narrow group', async () => {
    const map: ToolPermissionMap = {
      [DECLARED]: { allow: [{ field: 'url', literal: 'other.example' }] },
    };

    await expect(
      decide(mcpTool(DECLARED, true), map, true),
    ).resolves.toMatchObject({ decision: 'reject', reason: 'no_allow' });
  });

  it.each([
    ['a Workspace or operator server', mcpTool('mcp__web__fetch', false)],
    [
      'a code-owned tool',
      { ...mcpTool('read', false), classification: 'read_only' as const },
    ],
  ])('covers no tool of %s', async (_label, tool) => {
    await expect(decide(tool, {}, true)).resolves.toMatchObject({
      decision: 'reject',
      reason: 'no_allow',
    });
  });

  it('still refuses a declared tool in a read-only Run', async () => {
    await expect(
      decide(mcpTool(DECLARED, true), {}, true, 'read-only'),
    ).resolves.toMatchObject({
      decision: 'reject',
      reason: 'permission_mode_read_only',
    });
  });
});
