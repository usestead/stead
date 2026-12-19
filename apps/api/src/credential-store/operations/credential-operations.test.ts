import { describe, expect, it, vi } from 'vitest';

import { configuredCredentials } from '../../instance-config/configured-credentials';
import { BUILT_IN_DEFAULTS } from '../../instance-config/stead-config-defaults';
import {
  openCodexLogin,
  openMcpClient,
  openMcpGrant,
  sealPayload,
  type McpClientSecret,
  type McpGrantSecret,
  type PayloadBinding,
  type StoredSecret,
} from '../storage/credential-cipher';
import { DEFAULT_CREDENTIAL_REFRESH_OPTIONS } from '../credential-refresh-options';
import { CredentialOperations } from './credential-operations';
import { parseCredentialKeys } from '../credential-keys';
import type {
  StoredCredentialRepository,
  StoredCredentialRow,
} from '../storage/stored-credential.repository';

function row(
  overrides: Partial<StoredCredentialRow> = {},
): StoredCredentialRow {
  return {
    id: 'row-id',
    ownerUserId: null,
    name: 'codex',
    service: 'static',
    kind: 'api_key',
    status: 'active',
    version: 1,
    keyId: 'old-key',
    payloadFormat: 1,
    payload: Buffer.alloc(0),
    expiresAt: null,
    accountLabel: null,
    resource: null,
    issuer: null,
    grantGeneration: null,
    refreshOwner: null,
    refreshLeaseUntil: null,
    exchangeVersion: null,
    exchangeStartedAt: null,
    createdAt: new Date(0),
    updatedAt: new Date(0),
    ...overrides,
  };
}

function setup(
  options: {
    readonly references?: ReadonlyMap<string, 'api-key' | 'openai-codex'>;
    readonly rows?: ReadonlyArray<StoredCredentialRow>;
    readonly found?: StoredCredentialRow;
    readonly keys?: ReadonlyArray<string>;
  } = {},
) {
  const keyIds: Array<string> = [];

  const repository = {
    findInstallationByName: vi.fn(() => Promise.resolve(options.found)),
    listInstallation: vi.fn(() => Promise.resolve(options.rows ?? [])),
    listRowsForRotation: vi.fn(() => Promise.resolve(options.rows ?? [])),
    deleteById: vi.fn(() => Promise.resolve(true)),
    keyIdsInUse: vi.fn(() => Promise.resolve(keyIds)),
    purgeKeyIds: vi.fn<StoredCredentialRepository['purgeKeyIds']>(() =>
      Promise.resolve({}),
    ),
    markAbandonedExchangeNeedsLogin: vi.fn(() => Promise.resolve(undefined)),
    reencrypt: vi.fn<StoredCredentialRepository['reencrypt']>(() =>
      Promise.resolve(undefined),
    ),
    findById: vi.fn<StoredCredentialRepository['findById']>(() =>
      Promise.resolve(undefined),
    ),
    insertInstallation: vi.fn(() => Promise.resolve(row())),
    replacePayload: vi.fn(() => Promise.resolve(row())),
  };

  const keys = options.keys ?? [Buffer.alloc(32, 1).toString('base64')];
  const ring = parseCredentialKeys(keys);

  const config = {
    ...BUILT_IN_DEFAULTS,
    credentialStore: { keys },
  };

  const operations = new CredentialOperations(
    repository,
    ring,
    options.references ?? new Map([['codex', 'api-key']]),
    { config },
  );

  return { operations, repository, config };
}

function oldKeyRow() {
  const primaryKey = Buffer.alloc(32, 1).toString('base64');
  const oldKey = Buffer.alloc(32, 2).toString('base64');
  const oldRing = parseCredentialKeys([oldKey, primaryKey]);
  const currentRing = parseCredentialKeys([primaryKey, oldKey]);

  const binding = {
    id: 'old-row',
    ownerUserId: null,
    name: 'codex',
    service: 'static' as const,
    kind: 'api_key' as const,
  };

  const sealed = sealPayload(oldRing, binding, { key: 'old-static-key' });

  return {
    keys: [primaryKey, oldKey],
    primaryId: currentRing.primary?.id ?? '',
    row: row({ ...binding, ...sealed }),
  };
}

describe('CredentialOperations unit behavior', () => {
  it.each(['', '  ', 'a\rb', 'a\nb', 'a\0b'])(
    'rejects invalid key input %s before repository writes',
    async (key) => {
      const test = setup();
      await expect(
        test.operations.importStaticKey('codex', key),
      ).rejects.toThrow('the key must be one nonblank line');
      expect(test.repository.insertInstallation).not.toHaveBeenCalled();
      expect(test.repository.replacePayload).not.toHaveBeenCalled();
    },
  );

  it('Trims a final newline before protecting an imported key', async () => {
    const test = setup();
    const key = 'aB3$dEfG7hJkL9!mN0pQ';

    await expect(
      test.operations.importStaticKey('codex', `${key}\n`),
    ).resolves.toEqual({ version: 1 });
    expect(configuredCredentials(test.config)).toContain(key);
    expect(configuredCredentials(test.config)).not.toContain(`${key}\n`);
  });

  it('rejects an unreferenced name before repository writes', async () => {
    const test = setup();
    await expect(
      test.operations.importStaticKey('other', 'key'),
    ).rejects.toThrow('config does not reference other');
    expect(test.repository.findInstallationByName).not.toHaveBeenCalled();
    expect(test.repository.insertInstallation).not.toHaveBeenCalled();
  });

  it('rejects a name referenced as Codex before repository writes', async () => {
    const test = setup({ references: new Map([['codex', 'openai-codex']]) });
    await expect(
      test.operations.importStaticKey('codex', 'key'),
    ).rejects.toThrow('codex is a openai-codex Credential');
    expect(test.repository.insertInstallation).not.toHaveBeenCalled();
  });

  it('requires an encryption key before importing a static key', async () => {
    const test = setup({ keys: [] });

    await expect(
      test.operations.importStaticKey('codex', 'key'),
    ).rejects.toThrow('credentialStore.keys is necessary');
    expect(test.repository.insertInstallation).not.toHaveBeenCalled();
  });

  it('formats stored and missing states from configured references', async () => {
    const saved = row({
      keyId:
        parseCredentialKeys([Buffer.alloc(32, 1).toString('base64')]).primary
          ?.id ?? '',
      accountLabel: 'person@example.test',
      expiresAt: new Date('2026-01-02T00:00:00.000Z'),
    });

    const test = setup({ rows: [saved] });
    await expect(test.operations.status()).resolves.toEqual([
      {
        name: 'codex',
        kind: 'api-key',
        state: 'active',
        accountLabel: 'person@example.test',
        expiresAt: saved.expiresAt,
      },
    ]);
  });

  it('reports a stored row that needs login', async () => {
    const key = Buffer.alloc(32, 1).toString('base64');
    const ring = parseCredentialKeys([key]);

    const test = setup({
      rows: [
        row({
          keyId: ring.primary?.id ?? '',
          status: 'needs_login',
        }),
      ],
    });

    await expect(test.operations.status()).resolves.toMatchObject([
      { name: 'codex', kind: 'api-key', state: 'needs login' },
    ]);
  });

  it('returns not stored without attempting deletion', async () => {
    const test = setup();
    await expect(
      test.operations.disconnect('codex', { issuer: 'https://issuer.example' }),
    ).resolves.toEqual({ deleted: false, revocation: 'not_attempted' });
    expect(test.repository.deleteById).not.toHaveBeenCalled();
  });

  it('deletes a key-missing row and reports that revocation was not attempted', async () => {
    const test = setup({ found: row() });
    await expect(
      test.operations.disconnect('codex', { issuer: 'https://issuer.example' }),
    ).resolves.toEqual({ deleted: true, revocation: 'not_attempted' });
    expect(test.repository.deleteById).toHaveBeenCalledWith({
      id: 'row-id',
      expectedVersion: 1,
    });
  });

  it('deletes an API key and reports revocation as unsupported', async () => {
    const ring = parseCredentialKeys([Buffer.alloc(32, 1).toString('base64')]);
    const test = setup({ found: row({ keyId: ring.primary?.id ?? '' }) });
    await expect(
      test.operations.disconnect('codex', { issuer: 'https://issuer.example' }),
    ).resolves.toEqual({ deleted: true, revocation: 'not_supported' });
  });

  it('rejects a lost delete race without reporting successful deletion', async () => {
    const test = setup({ found: row() });
    test.repository.deleteById.mockResolvedValue(false);
    await expect(
      test.operations.disconnect('codex', { issuer: 'https://issuer.example' }),
    ).rejects.toThrow('the Credential changed; run disconnect again');
  });

  it('deletes a Codex row before revoking its refresh token', async () => {
    const key = Buffer.alloc(32, 1).toString('base64');
    const ring = parseCredentialKeys([key]);

    const binding = {
      id: 'row-id',
      ownerUserId: null,
      name: 'codex',
      service: 'openai-codex' as const,
      kind: 'oauth' as const,
    };

    const sealed = sealPayload(ring, binding, {
      accessToken: 'access',
      refreshToken: 'refresh-secret',
      idToken: 'identity',
      accountId: 'account',
    });

    const test = setup({
      found: row({ ...binding, ...sealed, keyId: ring.primary?.id ?? '' }),
    });

    const calls: Array<string> = [];
    test.repository.deleteById.mockImplementation(() => {
      calls.push('delete');

      return Promise.resolve(true);
    });

    const endpoint = {
      issuer: 'https://issuer.example',
      fetch: (_input: RequestInfo | URL, init?: RequestInit) => {
        calls.push('revoke');
        expect(init?.body).toContain('refresh-secret');

        return Promise.resolve(new Response('{}', { status: 200 }));
      },
    };

    await expect(
      test.operations.disconnect('codex', endpoint),
    ).resolves.toEqual({ deleted: true, revocation: 'confirmed' });
    expect(calls).toEqual(['delete', 'revoke']);

    test.repository.deleteById.mockImplementation(() => {
      calls.push('delete');

      return Promise.resolve(false);
    });
    await expect(test.operations.disconnect('codex', endpoint)).rejects.toThrow(
      'the Credential changed; run disconnect again',
    );
    expect(calls).toEqual(['delete', 'revoke', 'delete']);
  });
  it('reports missing-key rows as skipped during rotation', async () => {
    const test = setup({ rows: [row()] });

    await expect(test.operations.rotateKeys()).resolves.toEqual({
      rotated: 0,
      skipped: ['codex'],
      skippedOwnerRows: {},
      remaining: 1,
    });
    expect(test.repository.reencrypt).not.toHaveBeenCalled();
  });

  it('labels skipped MCP rows by their resource, issuer and kind', async () => {
    const test = setup({
      rows: [
        row({
          id: 'grant',
          name: null,
          service: 'mcp',
          kind: 'oauth',
          resource: 'https://mcp.example/mcp',
          issuer: 'https://auth.example',
        }),
        row({
          id: 'client',
          name: null,
          service: 'mcp',
          kind: 'oauth_client',
          issuer: 'https://auth.example',
        }),
      ],
    });

    const { skipped } = await test.operations.rotateKeys();

    expect(skipped).toEqual([
      'MCP grant https://mcp.example/mcp (issuer https://auth.example)',
      'MCP client registration (issuer https://auth.example)',
    ]);
    expect(skipped.join(' ')).not.toContain('unnamed');
  });

  it('Counts a successfully rotated credential', async () => {
    const fixture = oldKeyRow();
    const test = setup({ keys: fixture.keys, rows: [fixture.row] });
    const rotatedRow = row({ keyId: fixture.primaryId });
    test.repository.reencrypt.mockResolvedValue(rotatedRow);
    test.repository.listRowsForRotation
      .mockResolvedValueOnce([fixture.row])
      .mockResolvedValueOnce([rotatedRow]);

    await expect(test.operations.rotateKeys()).resolves.toEqual({
      rotated: 1,
      skipped: [],
      skippedOwnerRows: {},
      remaining: 0,
    });
    expect(test.repository.reencrypt).toHaveBeenCalledTimes(1);
  });

  it('counts a skipped owner row by kind and never labels it', async () => {
    const test = setup({
      rows: [
        row({
          id: 'owner-grant',
          name: null,
          ownerUserId: 'owner-a',
          service: 'mcp',
          kind: 'oauth',
          resource: 'https://mcp.example/mcp',
          issuer: 'https://auth.example',
        }),
      ],
    });

    const result = await test.operations.rotateKeys();

    expect(result.skipped).toEqual([]);
    expect(result.skippedOwnerRows).toEqual({ oauth: 1 });
    expect(JSON.stringify(result)).not.toContain('owner-a');
    expect(JSON.stringify(result)).not.toContain('mcp.example');
  });

  describe('purgeMissingKeys', () => {
    it('An empty key ring stops the purge', async () => {
      const test = setup({ keys: [] });

      await expect(test.operations.purgeMissingKeys(true)).rejects.toThrow(
        'credentialStore.keys is necessary',
      );
      expect(test.repository.purgeKeyIds).not.toHaveBeenCalled();
    });

    it('passes only the key ids in use that no configured key covers', async () => {
      const test = setup();

      const configured =
        parseCredentialKeys([Buffer.alloc(32, 1).toString('base64')]).primary
          ?.id ?? '';

      test.repository.keyIdsInUse.mockResolvedValue([configured, 'removed']);
      test.repository.purgeKeyIds.mockResolvedValue({ oauth: 2 });

      await expect(test.operations.purgeMissingKeys(false)).resolves.toEqual({
        confirmed: false,
        deleted: { oauth: 2 },
      });
      expect(test.repository.purgeKeyIds).toHaveBeenCalledWith({
        missingKeyIds: ['removed'],
        confirm: false,
      });
    });

    it('The purge removes nothing when every key is present', async () => {
      const test = setup();

      await expect(test.operations.purgeMissingKeys(true)).resolves.toEqual({
        confirmed: true,
        deleted: {},
      });
      expect(test.repository.purgeKeyIds).not.toHaveBeenCalled();
    });
  });

  describe('rotating rows of every codec', () => {
    const grant: McpGrantSecret = {
      accessToken: 'access',
      refreshToken: 'refresh',
      tokenType: 'Bearer',
      resource: 'https://mcp.example.test/mcp',
      issuer: 'https://auth.example.test/realm',
      tokenEndpoint: 'https://auth.example.test/token',
      clientId: 'client-a',
      tokenEndpointAuthMethod: 'none',
    };

    const clientSecret: McpClientSecret = {
      clientId: 'client-a',
      clientSecret: 'secret-a',
      redirectUri: 'https://stead.example.test/oauth/mcp/callback',
      tokenEndpointAuthMethod: 'client_secret_basic',
    };

    const codex = {
      accessToken: 'access',
      refreshToken: 'refresh',
      idToken: 'id',
      accountId: 'account',
    };

    const cases: ReadonlyArray<
      [
        string,
        PayloadBinding,
        StoredSecret,
        (
          ring: ReturnType<typeof parseCredentialKeys>,
          binding: PayloadBinding,
          sealed: { keyId: string; payloadFormat: number; payload: Buffer },
        ) => StoredSecret,
      ]
    > = [
      [
        'an MCP client registration',
        {
          id: 'mcp-client',
          ownerUserId: null,
          name: null,
          service: 'mcp',
          kind: 'oauth_client',
          resource: null,
          issuer: 'https://auth.example.test/realm',
        },
        clientSecret,
        openMcpClient,
      ],
      [
        'an MCP grant',
        {
          id: 'mcp-grant',
          ownerUserId: 'user-1',
          name: null,
          service: 'mcp',
          kind: 'oauth',
          resource: 'https://mcp.example.test/mcp',
          issuer: 'https://auth.example.test/realm',
        },
        grant,
        openMcpGrant,
      ],
      [
        'a Codex login',
        {
          id: 'codex-row',
          ownerUserId: null,
          name: 'codex',
          service: 'openai-codex',
          kind: 'oauth',
        },
        codex,
        openCodexLogin,
      ],
    ];

    it.each(cases)(
      'reseals %s under the primary key with its own binding',
      async (_, binding, secret, open) => {
        const fixture = oldKeyRow();

        const oldRing = parseCredentialKeys([
          fixture.keys[1] ?? '',
          fixture.keys[0] ?? '',
        ]);

        const currentRing = parseCredentialKeys(fixture.keys);

        const stored = row({
          ...binding,
          version: 3,
          ...sealPayload(oldRing, binding, secret),
        });

        const test = setup({ keys: fixture.keys, rows: [stored] });
        test.repository.reencrypt.mockResolvedValue(row());

        await expect(test.operations.rotateKeys()).resolves.toMatchObject({
          rotated: 1,
          skipped: [],
        });

        const [input] = test.repository.reencrypt.mock.calls[0] ?? [];

        expect(input).toMatchObject({
          id: binding.id,
          expectedVersion: 3,
          keyId: fixture.primaryId,
        });

        expect(open(currentRing, binding, input)).toEqual(secret);
      },
    );
  });

  it('Stops after three unsuccessful rotation attempts', async () => {
    const fixture = oldKeyRow();
    const test = setup({ keys: fixture.keys, rows: [fixture.row] });
    test.repository.findById.mockResolvedValue(fixture.row);

    await expect(test.operations.rotateKeys()).resolves.toMatchObject({
      rotated: 0,
      skipped: ['codex'],
    });
    expect(test.repository.reencrypt).toHaveBeenCalledTimes(3);
    expect(test.repository.findById).toHaveBeenCalledTimes(3);
  });

  it('Marks a row with an abandoned exchange as needing login', async () => {
    const fixture = oldKeyRow();

    const test = setup({
      keys: fixture.keys,
      rows: [row({ ...fixture.row, exchangeVersion: 3 })],
    });

    await expect(test.operations.rotateKeys()).resolves.toMatchObject({
      rotated: 0,
      skipped: ['codex'],
    });
    expect(
      test.repository.markAbandonedExchangeNeedsLogin,
    ).toHaveBeenCalledWith(
      {
        id: fixture.row.id,
        version: fixture.row.version,
        abandonedMs: DEFAULT_CREDENTIAL_REFRESH_OPTIONS.abandonedMs,
      },
      'rotation',
    );
    expect(test.repository.reencrypt).not.toHaveBeenCalled();
  });

  it('reports the rotate predicate and remaining non-primary keys', async () => {
    const primary = parseCredentialKeys([
      Buffer.alloc(32, 1).toString('base64'),
    ]).primary;

    const current = row({ keyId: primary?.id ?? '' });
    const test = setup({ rows: [current] });
    test.repository.listRowsForRotation
      .mockResolvedValueOnce([current])
      .mockResolvedValueOnce([current, row({ id: 'late', keyId: 'obsolete' })]);
    await expect(test.operations.rotateKeys()).resolves.toEqual({
      rotated: 0,
      skipped: [],
      skippedOwnerRows: {},
      remaining: 1,
    });
    expect(test.repository.reencrypt).not.toHaveBeenCalled();
  });
});
