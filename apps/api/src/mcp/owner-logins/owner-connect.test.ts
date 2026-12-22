import { describe, expect, it, vi } from 'vitest';

import type { McpGrantBindingRow } from '../../db/schema';
import { connectBinding, connectChatEntry } from './owner-connect';
import type { OwnerConnectDeps } from './owner-connect';

const OFFER = {
  authorizationUrl: 'https://auth.example/authorize?state=o.x',
  serverName: 'docs',
  resourceOrigin: 'https://mcp.example',
  issuerHost: 'auth.example',
};

function binding(): McpGrantBindingRow {
  return {
    id: 'binding-1',
    ownerUserId: 'owner-a',
    machine: 'devl',
    rootPath: '/srv/bound',
    serverName: 'docs',
    resource: 'https://mcp.example/mcp',
    issuer: 'https://auth.example',
    definitionDigest: 'd',
    digestKeyId: 'k',
    createdAt: new Date(0),
  };
}

function setup(
  options: { readonly root?: string | null } = {
    root: 'machine://devl/srv/work',
  },
) {
  const readEntry = vi.fn<OwnerConnectDeps['readEntry']>(() =>
    Promise.resolve({ url: 'https://mcp.example/mcp' }),
  );

  const start = vi.fn<OwnerConnectDeps['start']>(() => Promise.resolve(OFFER));

  const deps: OwnerConnectDeps = {
    readEntry,
    start,
    bindings: {
      binding: vi.fn((owner: string) =>
        Promise.resolve(owner === 'owner-a' ? binding() : undefined),
      ),
    },
    chatRoot: vi.fn(() => Promise.resolve(options.root)),
  };

  return { deps, readEntry, start };
}

describe('connectChatEntry', () => {
  it('Connect for a Workspace entry reads the entry from the Machine and root of the Chat', async () => {
    const test = setup();

    await expect(
      connectChatEntry(test.deps, 'owner-a', {
        chatId: 'chat-1',
        serverName: 'docs',
      }),
    ).resolves.toBe(OFFER);
    expect(test.deps.chatRoot).toHaveBeenCalledWith('owner-a', 'chat-1');
    expect(test.readEntry).toHaveBeenCalledWith(
      { machine: 'devl', rootPath: '/srv/work' },
      'docs',
    );
    expect(test.start).toHaveBeenCalledWith({
      ownerUserId: 'owner-a',
      serverName: 'docs',
      target: { machine: 'devl', rootPath: '/srv/work' },
      chatId: 'chat-1',
      entry: { url: 'https://mcp.example/mcp' },
    });
  });

  it.each([
    ['the owner has no such Chat', undefined],
    ['the Chat is in no Workspace', null],
    ['the root names no Machine', '/srv/local'],
  ])('finds nothing when %s', async (_name, root) => {
    const test = setup({ root });

    await expect(
      connectChatEntry(test.deps, 'owner-a', {
        chatId: 'chat-1',
        serverName: 'docs',
      }),
    ).resolves.toBeUndefined();
    expect(test.readEntry).not.toHaveBeenCalled();
    expect(test.start).not.toHaveBeenCalled();
  });

  it('finds nothing when the Workspace has no OAuth entry of that name', async () => {
    const test = setup();
    test.readEntry.mockResolvedValue(undefined);

    await expect(
      connectChatEntry(test.deps, 'owner-a', {
        chatId: 'chat-1',
        serverName: 'docs',
      }),
    ).resolves.toBeUndefined();
    expect(test.start).not.toHaveBeenCalled();
  });
});

describe('connectBinding', () => {
  it('Connect from a binding in Settings reads the entry from the Machine and root of the binding', async () => {
    const test = setup();

    await expect(
      connectBinding(test.deps, 'owner-a', 'binding-1'),
    ).resolves.toBe(OFFER);
    expect(test.readEntry).toHaveBeenCalledWith(
      { machine: 'devl', rootPath: '/srv/bound' },
      'docs',
    );
    expect(test.start).toHaveBeenCalledWith({
      ownerUserId: 'owner-a',
      serverName: 'docs',
      target: { machine: 'devl', rootPath: '/srv/bound' },
      entry: { url: 'https://mcp.example/mcp' },
    });
  });

  it('finds nothing for a binding of another owner', async () => {
    const test = setup();

    await expect(
      connectBinding(test.deps, 'owner-b', 'binding-1'),
    ).resolves.toBeUndefined();
    expect(test.readEntry).not.toHaveBeenCalled();
  });
});
