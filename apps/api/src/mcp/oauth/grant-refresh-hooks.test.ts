import { isString } from '@workspace/runtime-safety';
import { Response, type fetch as undiciFetch } from 'undici';
import { describe, expect, it, vi } from 'vitest';

import {
  CredentialRefreshUnavailableError,
  CredentialUnusableError,
} from '../../credential-store/credential-refresh-options';
import { parseCredentialKeys } from '../../credential-store/credential-keys';
import {
  openMcpGrant,
  sealPayload,
} from '../../credential-store/storage/credential-cipher';
import { createGrantRepositoryFake } from '../../testing/in-memory-grant-repository';
import {
  GRANT_ISSUER,
  GRANT_RESOURCE,
  grantRing,
  grantSecret,
  seedGrant,
} from '../../testing/mcp-grant-fixtures';
import { grantStoreOver } from '../../testing/mcp-grant-store-fixture';
import type { McpEgressSource, McpFetchFunction } from '../egress/mcp-fetch';
import { mcpGrantRefresh } from './grant-refresh-hooks';
import { McpRefreshFetches } from './refresh-fetches';

const KEY = { resource: GRANT_RESOURCE, issuer: GRANT_ISSUER };
const NEW_ACCESS = 'access-token-NEWNEWNEWNEW';

type Json = Readonly<Record<string, string | ReadonlyArray<string> | number>>;

function answer(body: Json, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function accessOver(
  repository: ReturnType<typeof createGrantRepositoryFake>,
  ring: typeof grantRing,
  protect: (value: string) => void,
  send: McpFetchFunction,
) {
  return grantStoreOver(repository, send, { ring, protect }).store;
}

function setup(
  send: McpFetchFunction = vi.fn(() =>
    Promise.resolve(
      answer({
        access_token: NEW_ACCESS,
        token_type: 'Bearer',
        expires_in: 3600,
      }),
    ),
  ),
) {
  const repository = createGrantRepositoryFake();
  const protect = vi.fn<(value: string) => void>();

  const access = accessOver(repository, grantRing, protect, send);

  return { repository, access, protect, send };
}

async function rejection(promise: Promise<unknown>) {
  return promise.then(
    () => undefined,
    (error: unknown) => error,
  );
}

describe('McpGrantStore.current', () => {
  it('reads the stored token and protects it without a refresh', async () => {
    const { repository, access, protect, send } = setup();
    const row = await seedGrant(repository);

    const grant = await access.current(KEY);

    expect(grant).toStrictEqual({
      id: row.id,
      ownerUserId: null,
      version: 1,
      generation: 1,
      refreshable: true,
      accessToken: grantSecret().accessToken,
    });
    expect(protect).toHaveBeenCalledWith(grantSecret().accessToken);
    expect(protect).toHaveBeenCalledWith(grantSecret().refreshToken);
    expect(send).not.toHaveBeenCalled();
  });

  it('reads the key by the canonical resource and the exact issuer', async () => {
    const { repository, access } = setup();
    await seedGrant(repository);

    await expect(
      access.current({
        resource: 'HTTPS://MCP.example:443/mcp/',
        issuer: GRANT_ISSUER,
      }),
    ).resolves.toMatchObject({ accessToken: grantSecret().accessToken });

    await expect(
      access.current({ resource: GRANT_RESOURCE, issuer: `${GRANT_ISSUER}/` }),
    ).rejects.toBeInstanceOf(CredentialUnusableError);
  });

  it('reads a newer token on each call', async () => {
    const { repository, access } = setup();
    const row = await seedGrant(repository);

    await access.current(KEY);
    repository.rows.delete(row.id);
    await seedGrant(
      repository,
      grantSecret({ accessToken: 'access-token-LOGIN0000000000' }),
    );

    await expect(access.current(KEY)).resolves.toMatchObject({
      accessToken: 'access-token-LOGIN0000000000',
    });
  });

  it('A refresh keeps the generation: a token that expires within the margin is refreshed', async () => {
    const { repository, access, send } = setup();

    const row = await seedGrant(
      repository,
      grantSecret(),
      new Date(repository.clock + 60_000),
    );

    const grant = await access.current(KEY);

    expect(grant).toMatchObject({
      accessToken: NEW_ACCESS,
      version: 2,
      generation: 1,
    });
    expect(send).toHaveBeenCalledTimes(1);
    const stored = repository.rows.get(row.id)!;
    expect(stored.grantGeneration).toBe(1);
    expect(openMcpGrant(grantRing, stored, stored)).toMatchObject({
      resource: GRANT_RESOURCE,
      accessToken: NEW_ACCESS,
    });
  });

  it('A refused connection retries: the refresh is sent on the next connection, once', async () => {
    const refused = Object.assign(
      new Error('connect ECONNREFUSED 93.184.216.34:443'),
      { code: 'ECONNREFUSED', syscall: 'connect' },
    );

    const send = vi
      .fn<McpFetchFunction>()
      .mockRejectedValueOnce(new TypeError('fetch failed', { cause: refused }))
      .mockResolvedValueOnce(
        answer({ access_token: NEW_ACCESS, token_type: 'Bearer' }),
      );

    const { repository, access } = setup(send);

    const row = await seedGrant(
      repository,
      grantSecret(),
      new Date(repository.clock + 1000),
    );

    await expect(access.current(KEY)).resolves.toMatchObject({
      accessToken: NEW_ACCESS,
    });
    expect(send).toHaveBeenCalledTimes(2);
    expect(repository.rows.get(row.id)?.status).toBe('active');
  });

  it('does not refresh a token that does not expire by the clock', async () => {
    const { repository, access, send } = setup();
    await seedGrant(repository, grantSecret(), null);

    await expect(access.current(KEY)).resolves.toMatchObject({
      accessToken: grantSecret().accessToken,
    });
    expect(send).not.toHaveBeenCalled();
  });

  it('fails with no grant', async () => {
    const { access } = setup();

    expect(await rejection(access.current(KEY))).toStrictEqual(
      new CredentialUnusableError('mcp grant', 'not_stored'),
    );
  });

  it('fails with a grant that needs a login', async () => {
    const { repository, access } = setup();
    const row = await seedGrant(repository);
    await repository.markNeedsLogin({
      id: row.id,
      expectedVersion: row.version,
    });

    expect(await rejection(access.current(KEY))).toStrictEqual(
      new CredentialUnusableError('mcp grant', 'needs_login', {
        id: row.id,
        generation: 1,
      }),
    );
  });

  it('fails when the key that sealed the grant is gone', async () => {
    const { repository, send } = setup();
    const row = await seedGrant(repository);

    const other = accessOver(
      repository,
      parseCredentialKeys([Buffer.alloc(32, 7).toString('base64')]),
      vi.fn(),
      send,
    );

    expect(await rejection(other.current(KEY))).toStrictEqual(
      new CredentialUnusableError('mcp grant', 'undecryptable', {
        id: row.id,
        generation: 1,
      }),
    );
  });

  it('serves an expiring token with no refresh token until it expires, then needs a login', async () => {
    const { repository, access, send } = setup();
    const { refreshToken: _unused, ...bare } = grantSecret();

    const row = await seedGrant(
      repository,
      bare,
      new Date(repository.clock + 60_000),
    );

    await expect(access.current(KEY)).resolves.toMatchObject({
      accessToken: bare.accessToken,
    });
    expect(repository.rows.get(row.id)?.status).toBe('active');

    repository.clock += 120_000;

    expect(await rejection(access.current(KEY))).toStrictEqual(
      new CredentialUnusableError('mcp grant', 'needs_login', {
        id: row.id,
        generation: 1,
      }),
    );
    expect(repository.rows.get(row.id)?.status).toBe('needs_login');
    expect(send).not.toHaveBeenCalled();
  });
});

describe('McpGrantStore.recover', () => {
  it('A recovery after one rejection uses a newer stored token and sends no refresh', async () => {
    const { repository, access, send } = setup();
    await seedGrant(
      repository,
      grantSecret({ accessToken: 'access-token-PEER00000000000' }),
    );

    await expect(
      access.recover(KEY, 'access-token-REJECTED0000000'),
    ).resolves.toMatchObject({
      accessToken: 'access-token-PEER00000000000',
    });
    expect(send).not.toHaveBeenCalled();
  });

  it('A refresh after one rejection happens once when the store still holds the rejected token', async () => {
    const { repository, access, send } = setup();
    await seedGrant(repository);

    const grant = await access.recover(KEY, grantSecret().accessToken);

    expect(grant.accessToken).toBe(NEW_ACCESS);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('is unavailable when the refresh could not send and the token was rejected', async () => {
    const { repository, access } = setup();
    await seedGrant(repository);

    repository.takeRefreshLease = () => Promise.resolve(undefined);

    expect(
      await rejection(access.recover(KEY, grantSecret().accessToken)),
    ).toBeInstanceOf(CredentialRefreshUnavailableError);
  });

  it('needs a login when a rejected grant has no refresh token', async () => {
    const { repository, access } = setup();
    const { refreshToken: _unused, ...bare } = grantSecret();
    const row = await seedGrant(repository, bare);

    expect(
      await rejection(access.recover(KEY, bare.accessToken)),
    ).toStrictEqual(
      new CredentialUnusableError('mcp grant', 'needs_login', {
        id: row.id,
        generation: 1,
      }),
    );
    expect(repository.rows.get(row.id)?.status).toBe('needs_login');
  });

  describe('a grant with no refresh token that a concurrent write moved', () => {
    /** The `needs_login` write matches no row: a write stored `storedToken` first, or deleted the row. */
    async function recoverAfterMove(storedToken: string | undefined) {
      const { repository, access } = setup();
      const { refreshToken: _unused, ...bare } = grantSecret();
      const row = await seedGrant(repository, bare);
      // The move lands first, so the write at the read version matches no row.
      repository.markNeedsLogin = async () => {
        if (storedToken === undefined) repository.rows.delete(row.id);
        else
          await repository.replaceGrant({
            id: row.id,
            expectedVersion: row.version,
            ...sealPayload(grantRing, row, {
              ...bare,
              accessToken: storedToken,
            }),
            expiresAt: null,
          });

        return undefined;
      };

      const outcome = await access.recover(KEY, bare.accessToken).then(
        (grant) => grant,
        (error: unknown) => error,
      );

      return {
        status: repository.rows.get(row.id)?.status,
        outcome,
        rowId: row.id,
      };
    }

    it('serves the token that a login stored', async () => {
      const { status, outcome } = await recoverAfterMove(
        'access-token-LOGIN000000000',
      );

      expect(outcome).toMatchObject({
        accessToken: 'access-token-LOGIN000000000',
        version: 2,
      });
      expect(status).toBe('active');
    });

    it.each([
      ['the newer row keeps the rejected token', grantSecret().accessToken],
      ['the row was deleted', undefined],
    ])('still needs a login when %s', async (_name, storedToken) => {
      const { outcome, rowId } = await recoverAfterMove(storedToken);

      expect(outcome).toStrictEqual(
        new CredentialUnusableError('mcp grant', 'needs_login', {
          id: rowId,
          generation: 1,
        }),
      );
    });
  });

  it('A permanent refresh failure needs a login', async () => {
    const refusal = vi.fn(() =>
      Promise.resolve(answer({ error: 'invalid_grant' }, 400)),
    );

    const { repository, access } = setup(refusal);
    const row = await seedGrant(repository);

    expect(
      await rejection(access.recover(KEY, grantSecret().accessToken)),
    ).toStrictEqual(
      new CredentialUnusableError('mcp grant', 'needs_login', {
        id: row.id,
        generation: 1,
      }),
    );
    expect(repository.rows.get(row.id)?.status).toBe('needs_login');
  });
});

describe('McpGrantStore writes', () => {
  it('marks only the version that the request carried', async () => {
    const { repository, access } = setup();
    const row = await seedGrant(repository);
    const carried = await access.current(KEY);

    await repository.replaceGrant({
      id: row.id,
      expectedVersion: row.version,
      keyId: row.keyId,
      payloadFormat: row.payloadFormat,
      payload: row.payload,
      expiresAt: null,
    });
    await access.markNeedsLogin(carried);

    expect(repository.rows.get(row.id)).toMatchObject({
      status: 'active',
      grantGeneration: 2,
    });

    await access.markNeedsLogin({ ...carried, version: 2 });

    expect(repository.rows.get(row.id)).toMatchObject({
      status: 'needs_login',
      grantGeneration: 2,
    });
  });

  it('records a challenge scope without changing the generation or the status', async () => {
    const { repository, access } = setup();
    const row = await seedGrant(repository);
    const carried = await access.current(KEY);

    await expect(
      access.recordChallengeScope(carried, 'read write'),
    ).resolves.toBe(true);

    const stored = repository.rows.get(row.id)!;
    expect(stored).toMatchObject({
      status: 'active',
      grantGeneration: 1,
      version: 2,
    });
    expect(stored.expiresAt).toStrictEqual(row.expiresAt);
    expect(openMcpGrant(grantRing, stored, stored).challengeScope).toBe(
      'read write',
    );
  });

  it.each(['read', 'a:b c/d', 'x'.repeat(1024)])(
    'records the valid challenge scope %j',
    async (scope) => {
      const { repository, access } = setup();
      const row = await seedGrant(repository);

      await expect(
        access.recordChallengeScope(await access.current(KEY), scope),
      ).resolves.toBe(true);

      const stored = repository.rows.get(row.id)!;
      expect(openMcpGrant(grantRing, stored, stored).challengeScope).toBe(
        scope,
      );
    },
  );

  it.each([
    undefined,
    '',
    ' read',
    'read ',
    'read  write',
    'read "write"',
    String.raw`read\write`,
    'read\nwrite',
    'café',
    'x'.repeat(1025),
  ])(
    'records no invalid challenge scope %j and keeps the stored one',
    async (scope) => {
      const { repository, access } = setup();

      const row = await seedGrant(
        repository,
        grantSecret({ challengeScope: 'write' }),
      );

      // Nothing is left to record: the server needs a login as it stands.
      await expect(
        access.recordChallengeScope(await access.current(KEY), scope),
      ).resolves.toBe(true);

      const stored = repository.rows.get(row.id)!;
      expect(stored.version).toBe(row.version);
      expect(openMcpGrant(grantRing, stored, stored).challengeScope).toBe(
        'write',
      );
    },
  );

  it('records no challenge scope while a peer holds the refresh lease or has an exchange in flight', async () => {
    const { repository, access, send } = setup();
    const row = await seedGrant(repository);
    const carried = await access.current(KEY);

    await repository.takeRefreshLease({
      id: row.id,
      version: row.version,
      owner: 'peer',
      leaseMs: 60_000,
    });
    await expect(access.recordChallengeScope(carried, 'write')).resolves.toBe(
      false,
    );

    expect(repository.rows.get(row.id)).toMatchObject({
      version: 1,
      refreshOwner: 'peer',
    });

    await repository.markExchangeStarted({
      id: row.id,
      version: row.version,
      owner: 'peer',
    });
    repository.clock += 120_000;
    await expect(access.recordChallengeScope(carried, 'write')).resolves.toBe(
      false,
    );

    // The lease ran out but the exchange marker still stands.
    expect(repository.rows.get(row.id)).toMatchObject({
      version: 1,
      exchangeVersion: 1,
    });
    expect(send).not.toHaveBeenCalled();
  });

  it('records no challenge scope for a version that changed', async () => {
    const { repository, access } = setup();
    const row = await seedGrant(repository);
    const carried = await access.current(KEY);
    await access.markNeedsLogin(carried);

    await expect(access.recordChallengeScope(carried, 'write')).resolves.toBe(
      false,
    );

    expect(repository.rows.get(row.id)?.status).toBe('needs_login');
    expect(
      openMcpGrant(
        grantRing,
        repository.rows.get(row.id)!,
        repository.rows.get(row.id)!,
      ).challengeScope,
    ).toBeUndefined();
  });

  it('keeps a challenge scope through a refresh', async () => {
    const { repository, access } = setup();

    const row = await seedGrant(
      repository,
      grantSecret({ challengeScope: 'write' }),
      new Date(repository.clock + 1000),
    );

    await access.current(KEY);

    const stored = repository.rows.get(row.id)!;
    expect(openMcpGrant(grantRing, stored, stored)).toMatchObject({
      accessToken: NEW_ACCESS,
      challengeScope: 'write',
    });
  });
});

describe('McpGrantStore.fingerprint and opening', () => {
  it('changes with a login and with no refresh or needs_login write', async () => {
    const { repository, access } = setup();

    const row = await seedGrant(
      repository,
      grantSecret(),
      new Date(repository.clock + 1000),
    );

    const other = await seedGrant(
      repository,
      grantSecret({ resource: 'https://other.example/mcp' }),
    );

    const before = await access.fingerprint(GRANT_RESOURCE);

    expect(before).toBe(`${row.id}:1`);
    expect(before).not.toContain(other.id);

    await access.current(KEY);
    await access.markNeedsLogin({
      id: row.id,
      ownerUserId: null,
      version: 2,
      generation: 1,
      accessToken: 'x',
      refreshable: true,
    });
    await expect(access.fingerprint('https://MCP.example/mcp')).resolves.toBe(
      before,
    );

    await repository.replaceGrant({
      id: row.id,
      expectedVersion: 3,
      keyId: row.keyId,
      payloadFormat: row.payloadFormat,
      payload: row.payload,
      expiresAt: null,
    });
    expect(await access.fingerprint(GRANT_RESOURCE)).toBe(`${row.id}:2`);

    const second = await seedGrant(
      repository,
      grantSecret({ issuer: 'https://other-issuer.example' }),
    );

    expect((await access.fingerprint(GRANT_RESOURCE)).split(',')).toStrictEqual(
      [`${row.id}:2`, `${second.id}:1`].toSorted(),
    );
  });

  it('reports a usable grant only when one is stored and active, with the fingerprint of the same read', async () => {
    const { repository, access } = setup();

    await expect(access.opening(KEY)).resolves.toStrictEqual({
      usable: false,
      fingerprint: '',
    });

    const row = await seedGrant(repository);
    await expect(access.opening(KEY)).resolves.toStrictEqual({
      usable: true,
      fingerprint: `${row.id}:1`,
    });

    await repository.markNeedsLogin({ id: row.id, expectedVersion: 1 });
    await expect(access.opening(KEY)).resolves.toStrictEqual({
      usable: false,
      fingerprint: `${row.id}:1`,
    });
  });

  it('fingerprints the resource as a failed request saw its own grant', async () => {
    const { repository, access } = setup();
    const own = await seedGrant(repository);

    const other = await seedGrant(
      repository,
      grantSecret({ issuer: 'https://other-issuer.example' }),
    );

    const elsewhere = await seedGrant(
      repository,
      grantSecret({ resource: 'https://elsewhere.example/mcp' }),
    );

    const seen = { id: own.id, generation: 1 };
    const fresh = await access.fingerprint(GRANT_RESOURCE);

    // No login since the request: the record equals a fresh read.
    await expect(access.fingerprintAsSeen(KEY, seen)).resolves.toBe(fresh);
    expect(fresh).not.toContain(elsewhere.id);

    // A login after the request bumps the generation: the record keeps the old one.
    await repository.replaceGrant({
      id: own.id,
      expectedVersion: 1,
      keyId: own.keyId,
      payloadFormat: own.payloadFormat,
      payload: own.payload,
      expiresAt: null,
    });

    const recorded = await access.fingerprintAsSeen(KEY, seen);

    expect(recorded).toBe(fresh);
    expect(await access.fingerprint(GRANT_RESOURCE)).not.toBe(recorded);

    // A request that found no row records none of its own key.
    await expect(access.fingerprintAsSeen(KEY, undefined)).resolves.toBe(
      `${other.id}:1`,
    );
  });

  it('judges the grant of its own issuer and fingerprints every issuer of the resource', async () => {
    const { repository, access } = setup();

    const other = await seedGrant(
      repository,
      grantSecret({ issuer: 'https://other-issuer.example' }),
    );

    const opening = await access.opening(KEY);

    expect(opening).toStrictEqual({
      usable: false,
      fingerprint: `${other.id}:1`,
    });

    const own = await seedGrant(repository);

    expect((await access.opening(KEY)).fingerprint.split(',')).toStrictEqual(
      [`${own.id}:1`, `${other.id}:1`].toSorted(),
    );
    await expect(
      access.opening({ ...KEY, issuer: `${GRANT_ISSUER}/` }),
    ).resolves.toMatchObject({ usable: false });
  });
});

describe('McpGrantStore disconnect during a refresh', () => {
  it('Disconnect of a grant during a refresh asks to revoke the returned token and stores nothing', async () => {
    const seen: Array<string> = [];

    const send: McpFetchFunction = vi.fn((url) => {
      const target = String(url);
      seen.push(target);

      if (target.endsWith('/token')) {
        // The owner disconnects while the token endpoint is answering.
        repository.rows.clear();

        return Promise.resolve(
          answer({
            access_token: NEW_ACCESS,
            refresh_token: 'refresh-token-ROTATED000000',
            token_type: 'Bearer',
          }),
        );
      }

      if (target.includes('.well-known')) {
        return Promise.resolve(
          answer({
            issuer: GRANT_ISSUER,
            authorization_endpoint: `${GRANT_ISSUER}/authorize`,
            token_endpoint: `${GRANT_ISSUER}/token`,
            revocation_endpoint: `${GRANT_ISSUER}/revoke`,
            response_types_supported: ['code'],
            code_challenge_methods_supported: ['S256'],
          }),
        );
      }

      return Promise.resolve(new Response(null, { status: 200 }));
    });

    const { repository, access } = setup(send);

    const row = await seedGrant(
      repository,
      grantSecret(),
      new Date(repository.clock + 1000),
    );

    expect(await rejection(access.current(KEY))).toStrictEqual(
      new CredentialUnusableError('mcp grant', 'not_stored', {
        id: row.id,
        generation: 1,
      }),
    );

    await vi.waitFor(() => expect(seen).toContain(`${GRANT_ISSUER}/revoke`));

    const revoke = vi
      .mocked(send)
      .mock.calls.find(([url]) => String(url).endsWith('/revoke'));

    expect(await new Response(revoke?.[1]?.body).text()).toContain(
      'refresh-token-ROTATED000000',
    );
    expect(repository.rows.size).toBe(0);
  });

  it('sends nothing to the revocation endpoint of metadata that names another issuer', async () => {
    const seen: Array<string> = [];

    const send: McpFetchFunction = vi.fn((url) => {
      const target = String(url);
      seen.push(target);

      if (target.endsWith('/token')) {
        repository.rows.clear();

        return Promise.resolve(
          answer({
            access_token: NEW_ACCESS,
            refresh_token: 'refresh-token-ROTATED000000',
            token_type: 'Bearer',
          }),
        );
      }

      return Promise.resolve(
        answer({
          issuer: 'https://other.example',
          authorization_endpoint: 'https://other.example/authorize',
          token_endpoint: 'https://other.example/token',
          revocation_endpoint: 'https://other.example/revoke',
          response_types_supported: ['code'],
          code_challenge_methods_supported: ['S256'],
        }),
      );
    });

    const { repository, access } = setup(send);
    await seedGrant(
      repository,
      grantSecret(),
      new Date(repository.clock + 1000),
    );

    await rejection(access.current(KEY));
    await vi.waitFor(() =>
      expect(seen.some((url) => url.includes('.well-known'))).toBe(true),
    );
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(seen.filter((url) => url.endsWith('/revoke'))).toStrictEqual([]);
  });

  it('ignores a failing revocation', async () => {
    const send: McpFetchFunction = vi.fn((url) => {
      if (String(url).endsWith('/token')) {
        repository.rows.clear();

        return Promise.resolve(
          answer({
            access_token: NEW_ACCESS,
            refresh_token: 'refresh-token-ROTATED000000',
            token_type: 'Bearer',
          }),
        );
      }

      return Promise.reject(new Error('metadata unreachable'));
    });

    const { repository, access } = setup(send);
    await seedGrant(
      repository,
      grantSecret(),
      new Date(repository.clock + 1000),
    );

    expect(await rejection(access.current(KEY))).toBeInstanceOf(
      CredentialUnusableError,
    );
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  });
});

describe('McpGrantStore cleanup after a write whose acknowledgment was lost', () => {
  const METADATA = {
    issuer: GRANT_ISSUER,
    authorization_endpoint: `${GRANT_ISSUER}/authorize`,
    token_endpoint: `${GRANT_ISSUER}/token`,
    revocation_endpoint: `${GRANT_ISSUER}/revoke`,
    response_types_supported: ['code'],
    code_challenge_methods_supported: ['S256'],
  };

  const PEER_ACCESS = 'access-token-PEER00000000000';
  const ROTATED = 'refresh-token-ROTATED000000';

  /**
   * The refresh answer commits unacknowledged, and a peer then refreshes the
   * committed version and stores `peerRefresh` with another access token.
   */
  async function lostWriteThenPeer(
    answered: Json,
    peerRefresh: string,
  ): Promise<Array<string>> {
    const seen: Array<string> = [];

    const send: McpFetchFunction = vi.fn((url) => {
      seen.push(String(url));

      return Promise.resolve(
        String(url).endsWith('/token')
          ? answer({
              access_token: NEW_ACCESS,
              token_type: 'Bearer',
              ...answered,
            })
          : String(url).includes('.well-known')
            ? answer(METADATA)
            : new Response(null, { status: 200 }),
      );
    });

    const { repository, access } = setup(send);

    const row = await seedGrant(
      repository,
      grantSecret(),
      new Date(repository.clock + 1000),
    );

    let release: () => void = () => undefined;
    repository.lostAcknowledgments = 1;
    repository.heldAcknowledgment = new Promise<void>(
      (resolve) => (release = resolve),
    );

    const current = access.current(KEY);

    await vi.waitFor(() =>
      expect(repository.rows.get(row.id)?.version).toBe(2),
    );
    const committed = repository.rows.get(row.id)!;

    repository.rows.set(row.id, {
      ...committed,
      ...sealPayload(
        grantRing,
        committed,
        grantSecret({ accessToken: PEER_ACCESS, refreshToken: peerRefresh }),
      ),
      version: committed.version + 1,
      expiresAt: new Date(repository.clock + 3_600_000),
    });

    release();
    await expect(current).resolves.toMatchObject({ accessToken: PEER_ACCESS });

    // Cleanup is not awaited: give it the time a revocation would take.
    await new Promise((resolve) => setTimeout(resolve, 20));

    return seen;
  }

  it.each([
    [
      'an answer that kept the sent refresh token',
      {},
      grantSecret().refreshToken!,
    ],
    [
      'a later refresh that kept the answered one',
      { refresh_token: ROTATED },
      ROTATED,
    ],
  ])(
    'revokes nothing that the stored row holds: %s',
    async (_name, answered, peerRefresh) => {
      const seen = await lostWriteThenPeer(answered, peerRefresh);

      expect(seen.filter((url) => !url.endsWith('/token'))).toStrictEqual([]);
    },
  );

  it('revokes a rotated refresh token that no stored row holds', async () => {
    const seen = await lostWriteThenPeer(
      { refresh_token: ROTATED },
      'refresh-token-PEER0000000000',
    );

    expect(seen).toContain(`${GRANT_ISSUER}/revoke`);
  });
});

describe('McpGrantStore with overlapping refreshes of one row', () => {
  it('lets a flight on a newer version refresh after the flight on the older one returned', async () => {
    const SECOND = 'access-token-SECONDSECOND';

    const send = vi
      .fn<McpFetchFunction>()
      .mockResolvedValueOnce(
        answer({
          access_token: NEW_ACCESS,
          token_type: 'Bearer',
          expires_in: 60,
        }),
      )
      .mockResolvedValueOnce(
        answer({
          access_token: SECOND,
          token_type: 'Bearer',
          expires_in: 3600,
        }),
      );

    const { repository, access } = setup(send);

    const row = await seedGrant(
      repository,
      grantSecret(),
      new Date(repository.clock + 60_000),
    );

    // The first refresh commits version 2, which expires inside the margin,
    // and is held before it can return.
    let release: () => void = () => undefined;
    repository.heldAcknowledgment = new Promise<void>(
      (resolve) => (release = resolve),
    );

    const first = access.current(KEY);

    await vi.waitFor(() =>
      expect(repository.rows.get(row.id)?.version).toBe(2),
    );

    // A peer holds the lease of version 2, so the second flight waits for it.
    const committed = repository.rows.get(row.id)!;

    repository.rows.set(row.id, {
      ...committed,
      refreshOwner: 'peer',
      refreshLeaseUntil: new Date(repository.clock + 3_600_000),
    });

    const second = access.recover(KEY, NEW_ACCESS);

    release();
    await first;

    // The first flight has returned. The peer lets go.
    repository.rows.set(row.id, {
      ...repository.rows.get(row.id)!,
      refreshOwner: null,
      refreshLeaseUntil: null,
    });

    await expect(second).resolves.toMatchObject({ accessToken: SECOND });
    expect(repository.rows.get(row.id)?.status).toBe('active');
  });
});

describe('mcpGrantRefresh', () => {
  /** An entry that names the private authorization server, so it is exempt. */
  const NAMING = {
    kind: 'operator' as const,
    serverUrl: GRANT_RESOURCE,
    authorizationServer: GRANT_ISSUER,
  };

  const METADATA = {
    issuer: GRANT_ISSUER,
    authorization_endpoint: `${GRANT_ISSUER}/authorize`,
    token_endpoint: `${GRANT_ISSUER}/token`,
    revocation_endpoint: `${GRANT_ISSUER}/revoke`,
    response_types_supported: ['code'],
    code_challenge_methods_supported: ['S256'],
  };

  type Routes = Readonly<Record<string, () => Response>>;

  const urlOf = (input: Parameters<typeof undiciFetch>[0]) =>
    isString(input) ? input : 'href' in input ? input.href : input.url;

  /** Every host resolves to a private address: only an exempt one is reached. */
  function hooksOver(routes: Routes) {
    const transport = vi.fn<typeof undiciFetch>((input) =>
      Promise.resolve(
        routes[urlOf(input)]?.() ?? new Response('', { status: 404 }),
      ),
    );

    const fetches = new McpRefreshFetches({
      privateHosts: [],
      resolve: () => Promise.resolve([{ address: '10.0.0.5', family: 4 }]),
      deadlineMs: 45_000,
      fetch: transport,
    });

    const hooks = (source: McpEgressSource) =>
      mcpGrantRefresh({
        fetches,
        source,
        client: () =>
          Promise.resolve({
            clientId: 'client-1',
            tokenEndpointAuthMethod: 'none',
          }),
        protect: () => undefined,
      });

    const asked = () => transport.mock.calls.map(([url]) => urlOf(url));

    return { fetches, hooks, asked };
  }

  const ROUTES = {
    [`${GRANT_ISSUER}/token`]: () =>
      answer({ access_token: NEW_ACCESS, token_type: 'Bearer' }),
    [`${GRANT_ISSUER}/.well-known/oauth-authorization-server`]: () =>
      answer(METADATA),
    [`${GRANT_ISSUER}/revoke`]: () => new Response(null),
  } satisfies Routes;

  it("admits a refresh and a revocation with its own entry's exemption, never another's", async () => {
    const { hooks, asked } = hooksOver(ROUTES);
    // Same resource and issuer, but it does not name the private server.
    const discovering = hooks({ kind: 'operator', serverUrl: GRANT_RESOURCE });
    const naming = hooks(NAMING);

    await expect(naming.exchange(grantSecret())).resolves.toMatchObject({
      outcome: 'refreshed',
    });
    await expect(discovering.exchange(grantSecret())).resolves.toStrictEqual({
      outcome: 'not_sent',
    });
    await discovering.discard(grantSecret(), []);

    expect(asked()).toStrictEqual([`${GRANT_ISSUER}/token`]);

    await naming.discard(grantSecret(), []);

    expect(asked()).toContain(`${GRANT_ISSUER}/revoke`);
  });

  it('sends nothing once its fetches are disposed', async () => {
    const { fetches, hooks, asked } = hooksOver(ROUTES);
    const naming = hooks(NAMING);
    fetches.dispose();

    await expect(naming.exchange(grantSecret())).resolves.toStrictEqual({
      outcome: 'not_sent',
    });
    await naming.discard(grantSecret(), []);

    expect(asked()).toStrictEqual([]);
  });

  it('revokes at the endpoint of an issuer that serves only OpenID Connect discovery', async () => {
    const { hooks, asked } = hooksOver({
      [`${GRANT_ISSUER}/.well-known/openid-configuration`]: () =>
        answer({
          ...METADATA,
          jwks_uri: `${GRANT_ISSUER}/jwks`,
          subject_types_supported: ['public'],
          id_token_signing_alg_values_supported: ['RS256'],
        }),
      [`${GRANT_ISSUER}/revoke`]: () => new Response(null),
    });

    await hooks(NAMING).discard(grantSecret(), []);

    expect(asked()).toContain(`${GRANT_ISSUER}/revoke`);
  });
});
