import { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it, vi } from 'vitest';

import { parseCredentialKeys } from '../../credential-store/credential-keys';
import type { OwnerMcpLogins } from '../../credential-store/mcp-grants';
import type { TenantRunner } from '../../db/tenant-db.service';
import { grantSecret } from '../../testing/mcp-grant-fixtures';
import type { McpClientRegistry } from '../oauth/client-registry';
import type { OwnerGrantDisconnectDeps } from '../owner-grants/owner-grant-disconnect';
import {
  ownerLoginDeps,
  ownerLoginRouteDeps,
  readDeclaredEntry,
} from './owner-login-wiring';
import { declaredServerRow } from '../../testing/owner-server-rows';

const dialect = new PgDialect();

function disconnectDeps(): OwnerGrantDisconnectDeps {
  return {
    grants: { remove: () => Promise.resolve({ deleted: false }) },
    registrations: { find: () => Promise.resolve(undefined) },
    clients: [
      {
        issuer: 'https://auth.example',
        clientId: 'c',
        tokenEndpointAuthMethod: 'none',
      },
    ],
    privateHosts: [{ host: 'auth.lan' }],
    resolve: () => Promise.reject(new Error('no network')),
    protect: vi.fn(),
  };
}

function loginsDouble() {
  return {
    challengeScope: vi.fn(),
    start: vi.fn(),
    claim: vi.fn(),
    discard: vi.fn(),
    finish: vi.fn(),
    binding: vi.fn(),
  } satisfies Pick<
    OwnerMcpLogins,
    'challengeScope' | 'start' | 'claim' | 'discard' | 'finish' | 'binding'
  >;
}

const registry: Pick<McpClientRegistry, 'resolveClient' | 'rejectExchange'> = {
  resolveClient: () => Promise.reject(new Error('unused')),
  rejectExchange: () => Promise.resolve('invalid_client'),
};

describe('ownerLoginDeps', () => {
  it('uses the client settings, private hosts, and protection of the grant disconnect', () => {
    const disconnect = disconnectDeps();
    const readEntry = vi.fn();
    const readDeclared = vi.fn();
    const ring = parseCredentialKeys([Buffer.alloc(32, 3).toString('base64')]);

    const deps = ownerLoginDeps(disconnect, loginsDouble(), registry, {
      ring,
      readEntry,
      readDeclared,
    });

    expect(deps.clients).toBe(disconnect.clients);
    expect(deps.registrations).toBe(disconnect.registrations);
    expect(deps.protect).toBe(disconnect.protect);
    expect(deps.readEntry).toBe(readEntry);
    expect(deps.readDeclared).toBe(readDeclared);
    expect(deps.ring).toBe(ring);
    expect(deps.now()).toBeGreaterThan(0);

    const guarded = deps.fetchFor();

    expect(guarded.resource).not.toBe(guarded.authorization);
    guarded.dispose();
  });

  it('revokes the refresh token of a discarded exchange and protects it first', async () => {
    const disconnect = disconnectDeps();

    const deps = ownerLoginDeps(disconnect, loginsDouble(), registry, {
      ring: parseCredentialKeys([Buffer.alloc(32, 3).toString('base64')]),
      readEntry: vi.fn(),
      readDeclared: vi.fn(),
    });

    deps.discardTokens(grantSecret({ refreshToken: 'refresh-lost' }));

    await vi.waitFor(() =>
      expect(disconnect.protect).toHaveBeenCalledWith('refresh-lost'),
    );
  });

  it('sends nothing for a discarded exchange with no refresh token', () => {
    const disconnect = disconnectDeps();

    const deps = ownerLoginDeps(disconnect, loginsDouble(), registry, {
      ring: parseCredentialKeys([Buffer.alloc(32, 3).toString('base64')]),
      readEntry: vi.fn(),
      readDeclared: vi.fn(),
    });

    const { refreshToken: _dropped, ...withoutRefresh } = grantSecret();

    deps.discardTokens(withoutRefresh);

    expect(disconnect.protect).not.toHaveBeenCalled();
  });
});

describe('ownerLoginRouteDeps', () => {
  function routeDeps(rows: ReadonlyArray<{ root: string | null }>) {
    const wheres: Array<string> = [];
    const owners: Array<string> = [];

    const tx = {
      select: () => ({
        from: () => ({
          where: (condition: SQL) => {
            wheres.push(dialect.sqlToQuery(condition).sql);

            return { limit: () => Promise.resolve(rows) };
          },
        }),
      }),
    };

    const tenantDb: TenantRunner = {
      runAs: (ownerUserId, work) => {
        owners.push(ownerUserId);

        return work(asTransaction(tx));
      },
    };

    const login = ownerLoginDeps(disconnectDeps(), loginsDouble(), registry, {
      ring: parseCredentialKeys([Buffer.alloc(32, 3).toString('base64')]),
      readEntry: vi.fn(),
      readDeclared: vi.fn(),
    });

    return {
      deps: ownerLoginRouteDeps(
        login,
        { bindings: loginsDouble(), declarations: { list: vi.fn() } },
        tenantDb,
      ),
      login,
      wheres,
      owners,
    };
  }

  it('reads the root of a Chat as its owner, with an owner predicate', async () => {
    const test = routeDeps([{ root: 'machine://devl/srv/work' }]);

    await expect(test.deps.chatRoot('owner-a', 'chat-1')).resolves.toBe(
      'machine://devl/srv/work',
    );
    expect(test.owners).toEqual(['owner-a']);
    expect(test.wheres).toEqual([
      '(("chats"."id" = $1) and ("chats"."owner_user_id" = $2))',
    ]);
    expect(test.deps.readEntry).toBe(test.login.readEntry);
  });

  it('finds no Chat when the owner has none of that id', async () => {
    const test = routeDeps([]);

    await expect(
      test.deps.chatRoot('owner-a', 'chat-1'),
    ).resolves.toBeUndefined();
  });

  it('keeps a Chat with no Workspace apart from a missing Chat', async () => {
    const test = routeDeps([{ root: null }]);

    await expect(test.deps.chatRoot('owner-a', 'chat-1')).resolves.toBeNull();
  });
});

describe('readDeclaredEntry', () => {
  const rows = [
    declaredServerRow({ name: 'docs', url: 'https://mcp.example/mcp' }),
    declaredServerRow({
      name: 'open',
      url: 'https://open.example/mcp',
      authMode: 'none',
    }),
  ];

  const list = vi.fn(() => Promise.resolve(rows));

  it('reads the `oauth` declaration of the owner with exactly that name', async () => {
    await expect(
      readDeclaredEntry({ list }, 'owner-a', 'docs'),
    ).resolves.toEqual({ url: 'https://mcp.example/mcp' });
    expect(list).toHaveBeenCalledWith('owner-a');
  });

  it.each(['open', 'DOCS', 'gone'])('finds no entry for %s', async (name) => {
    await expect(
      readDeclaredEntry({ list }, 'owner-a', name),
    ).resolves.toBeUndefined();
  });
});

function asTransaction<D>(double: D): never {
  // SAFETY: the double implements the transaction members chatRoot calls.
  // eslint-disable-next-line typescript/no-unsafe-type-assertion
  return double as never;
}
