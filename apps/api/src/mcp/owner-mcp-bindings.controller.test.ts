import { ConflictException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

import { parseCredentialKeys } from '../credential-store/credential-keys';
import type { OwnerGrantSummary } from '../credential-store/mcp-grants';
import type { McpGrantBindingRow } from '../db/schema';
import { OwnerMcpBindingsController } from './owner-mcp-bindings.controller';
import type { OwnerBindingDeps } from './owner-logins/owner-binding';

const BINDING: McpGrantBindingRow = {
  id: 'binding-1',
  ownerUserId: 'owner-a',
  machine: 'devl',
  rootPath: '/srv/work',
  serverName: 'docs',
  resource: 'https://mcp.example/mcp',
  issuer: 'https://auth.example',
  definitionDigest: 'd',
  digestKeyId: 'k',
  createdAt: new Date(0),
};

const GRANT: OwnerGrantSummary = {
  id: 'grant-1',
  resource: 'https://mcp.example/mcp',
  issuer: 'https://auth.example',
  state: 'active',
  expiresAt: null,
};

function setup(
  options: {
    readonly root?: string;
    readonly operatorServerIds?: ReadonlyArray<string>;
    readonly disconnected?: boolean;
  } = {},
) {
  const disconnect = vi.fn(() => Promise.resolve(options.disconnected ?? true));

  const list = vi.fn(() => Promise.resolve([BINDING]));

  const deps: OwnerBindingDeps = {
    ring: parseCredentialKeys([Buffer.alloc(32, 4).toString('base64')]),
    readEntry: () => Promise.resolve({ url: 'https://mcp.example/mcp' }),
    chatRoot: () => Promise.resolve(options.root ?? 'machine://devl/srv/work'),
    bindings: {
      confirm: () => Promise.resolve(true),
      disconnect,
      list,
    },
    grants: { list: () => Promise.resolve([GRANT]) },
    operatorServerIds: options.operatorServerIds ?? [],
  };

  return {
    controller: new OwnerMcpBindingsController(deps),
    disconnect,
    list,
  };
}

const BODY = {
  chatId: 'chat-1',
  root: 'machine://devl/srv/work',
  server: 'docs',
  resource: 'https://mcp.example/mcp',
  issuer: 'https://auth.example',
  digest: 'a'.repeat(64),
  digestKeyId: 'k',
};

async function rejectionOf(run: Promise<unknown>): Promise<Error> {
  try {
    await run;
  } catch (error) {
    if (error instanceof Error) return error;
  }

  throw new Error('the request succeeded');
}

describe('OwnerMcpBindingsController', () => {
  it('lists the bindings of the caller with the state of their grants and no digest', async () => {
    const test = setup();

    await expect(test.controller.list('owner-a')).resolves.toStrictEqual({
      bindings: [
        {
          id: 'binding-1',
          serverName: 'docs',
          machine: 'devl',
          rootPath: '/srv/work',
          resource: 'https://mcp.example/mcp',
          issuer: 'https://auth.example',
          state: 'active',
        },
      ],
    });
    expect(test.list).toHaveBeenCalledWith('owner-a');
  });

  it('answers 404 when the Chat is in no Machine Workspace', async () => {
    const test = setup({ root: '/srv/local' });

    await expect(
      rejectionOf(test.controller.confirm('owner-a', BODY)),
    ).resolves.toBeInstanceOf(NotFoundException);
  });

  it('answers 409 with the reason of a refused confirmation', async () => {
    const test = setup({ operatorServerIds: ['Docs'] });

    const error = await rejectionOf(test.controller.confirm('owner-a', BODY));

    expect(error).toBeInstanceOf(ConflictException);
    expect(
      error instanceof ConflictException ? error.getResponse() : undefined,
    ).toStrictEqual({ reason: 'name_collision' });
  });

  it('refuses a digest that does not match the entry', async () => {
    const error = await rejectionOf(
      setup().controller.confirm('owner-a', BODY),
    );

    expect(
      error instanceof ConflictException ? error.getResponse() : undefined,
    ).toStrictEqual({ reason: 'server_changed' });
  });

  it('disconnects a binding of the caller, and answers 404 for any other id', async () => {
    const test = setup();

    await expect(
      test.controller.disconnect('owner-a', 'b1'),
    ).resolves.toBeUndefined();
    expect(test.disconnect).toHaveBeenCalledWith('owner-a', 'b1');

    await expect(
      rejectionOf(
        setup({ disconnected: false }).controller.disconnect('owner-b', 'b1'),
      ),
    ).resolves.toBeInstanceOf(NotFoundException);
  });
});
