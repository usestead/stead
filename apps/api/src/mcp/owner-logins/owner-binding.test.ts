import { describe, expect, it, vi } from 'vitest';

import { parseCredentialKeys } from '../../credential-store/credential-keys';
import type { McpGrantBindingRow } from '../../db/schema';
import { keyedDefinitionDigest } from '../oauth/definition-digest';
import {
  confirmBinding,
  supersededBindings,
  workspaceEntryFacts,
  type OwnerBindingDeps,
} from './owner-binding';

const OLD = Buffer.alloc(32, 1).toString('base64');
const NEW = Buffer.alloc(32, 2).toString('base64');
const oldRing = parseCredentialKeys([OLD]);
const rotated = parseCredentialKeys([NEW, OLD]);
const ENTRY = { url: 'https://mcp.example/mcp', scope: 'read' };
const FACTS = workspaceEntryFacts('docs', ENTRY);
const TARGET = { machine: 'devl', rootPath: '/srv/work' };

function row(
  id: string,
  digest: { readonly digest: string; readonly keyId: string },
): McpGrantBindingRow {
  return {
    id,
    ownerUserId: 'owner-a',
    ...TARGET,
    serverName: 'docs',
    resource: 'https://mcp.example/mcp',
    issuer: 'https://auth.example',
    definitionDigest: digest.digest,
    digestKeyId: digest.keyId,
    createdAt: new Date(0),
  };
}

describe('workspaceEntryFacts', () => {
  it('digests the server id, the transport http, the URL, and the scope', () => {
    expect(FACTS).toEqual({
      serverId: 'docs',
      transport: 'http',
      url: 'https://mcp.example/mcp',
      oauth: { scope: 'read' },
    });
    expect(
      workspaceEntryFacts('docs', { url: 'https://mcp.example/mcp' }).oauth,
    ).toStrictEqual({});
  });
});

describe('supersededBindings', () => {
  it('replaces the same entry under an old key and a binding of a removed key, and keeps the rest', () => {
    const next = keyedDefinitionDigest(rotated, FACTS);
    const old = keyedDefinitionDigest(oldRing, FACTS);

    const changed = keyedDefinitionDigest(
      rotated,
      workspaceEntryFacts('docs', { url: 'https://mcp.example/other' }),
    );

    expect(
      supersededBindings(
        rotated,
        FACTS,
        [
          row('same-entry-old-key', old),
          row('removed-key', { digest: 'a'.repeat(64), keyId: 'gone' }),
          row('other-entry', changed),
          row('equal', next),
        ],
        next,
      ),
    ).toEqual(['same-entry-old-key', 'removed-key']);
  });
});

function setup(
  options: {
    readonly root?: string | null;
    readonly entry?: typeof ENTRY;
    readonly noGrant?: boolean;
    readonly rows?: ReadonlyArray<McpGrantBindingRow>;
    readonly operatorServerIds?: ReadonlyArray<string>;
  } = {},
) {
  const picked: Array<ReadonlyArray<string>> = [];

  // The store reads the rows under its grant lock and hands them to the pick.
  const confirm = vi.fn<OwnerBindingDeps['bindings']['confirm']>(
    (_owner, _binding, supersede) => {
      picked.push(supersede(options.rows ?? []));

      return Promise.resolve(options.noGrant !== true);
    },
  );

  const deps: OwnerBindingDeps = {
    ring: rotated,
    readEntry: vi.fn(() =>
      Promise.resolve('entry' in options ? options.entry : ENTRY),
    ),
    chatRoot: vi.fn(() =>
      Promise.resolve(
        'root' in options ? options.root : 'machine://devl/srv/work',
      ),
    ),
    bindings: {
      confirm,
      disconnect: vi.fn(),
      list: vi.fn(),
    },
    grants: { list: vi.fn() },
    operatorServerIds: options.operatorServerIds ?? ['search'],
  };

  return { deps, confirm, picked };
}

const request = (digest = keyedDefinitionDigest(rotated, FACTS)) => ({
  chatId: 'chat-1',
  root: 'machine://devl/srv/work',
  serverName: 'docs',
  resource: 'https://mcp.example/mcp/',
  issuer: 'https://auth.example',
  digest,
});

describe('confirmBinding', () => {
  it('A card of another Workspace root is refused: the Chat switched roots since', async () => {
    const test = setup({ root: 'machine://devl/srv/other' });

    await expect(confirmBinding(test.deps, 'owner-a', request())).resolves.toBe(
      'server_changed',
    );
    expect(test.deps.readEntry).not.toHaveBeenCalled();
    expect(test.confirm).not.toHaveBeenCalled();
  });

  it('The owner confirms: the binding names the root of the Chat and a digest under the first key', async () => {
    const test = setup();

    await expect(confirmBinding(test.deps, 'owner-a', request())).resolves.toBe(
      'confirmed',
    );
    expect(test.deps.chatRoot).toHaveBeenCalledWith('owner-a', 'chat-1');
    expect(test.deps.readEntry).toHaveBeenCalledWith(TARGET, 'docs');
    expect(test.confirm).toHaveBeenCalledWith(
      'owner-a',
      {
        ...TARGET,
        serverName: 'docs',
        key: {
          resource: 'https://mcp.example/mcp/',
          issuer: 'https://auth.example',
        },
        digest: keyedDefinitionDigest(rotated, FACTS),
      },
      expect.any(Function),
    );
    expect(test.picked).toEqual([[]]);
  });

  it('A confirmation after a rotation leaves one binding', async () => {
    const old = keyedDefinitionDigest(oldRing, FACTS);
    const test = setup({ rows: [row('old', old)] });

    await expect(
      confirmBinding(test.deps, 'owner-a', request(old)),
    ).resolves.toBe('confirmed');
    expect(test.confirm.mock.calls[0]?.[1].digest.keyId).toBe(
      rotated.primary?.id,
    );
    expect(test.picked).toEqual([['old']]);
  });

  it('The entry changed after the card was shown', async () => {
    const test = setup({
      entry: { url: 'https://mcp.example/mcp', scope: 'write' },
    });

    await expect(confirmBinding(test.deps, 'owner-a', request())).resolves.toBe(
      'server_changed',
    );
    expect(test.confirm).not.toHaveBeenCalled();
  });

  it('refuses a resource on another origin than the entry', async () => {
    const test = setup();

    await expect(
      confirmBinding(test.deps, 'owner-a', {
        ...request(),
        resource: 'https://other.example/mcp',
      }),
    ).resolves.toBe('server_changed');
    expect(test.confirm).not.toHaveBeenCalled();
  });

  it.each([
    ['Docs', 'docs'],
    ['docs', 'DOCS'],
    ['docs', 'docs'],
  ])(
    'A shadowing entry cannot be bound: entry %s, operator server %s',
    async (entry, operator) => {
      const test = setup({ operatorServerIds: [operator] });

      await expect(
        confirmBinding(test.deps, 'owner-a', {
          ...request(),
          serverName: entry,
        }),
      ).resolves.toBe('name_collision');
      expect(test.deps.readEntry).not.toHaveBeenCalled();
      expect(test.confirm).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['the owner has no such Chat', { root: undefined }],
    ['the Chat is in no Workspace', { root: null }],
    ['the entry is gone', { entry: undefined }],
  ])('finds nothing when %s', async (_name, options) => {
    const test = setup(options);

    await expect(confirmBinding(test.deps, 'owner-a', request())).resolves.toBe(
      'not_found',
    );
    expect(test.confirm).not.toHaveBeenCalled();
  });

  it('needs a grant of the key that the card named', async () => {
    const test = setup({ noGrant: true });

    await expect(confirmBinding(test.deps, 'owner-a', request())).resolves.toBe(
      'no_grant',
    );
  });
});
