import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { Response } from 'undici';
import { z } from 'zod';

import { parseCredentialKeys } from '../../credential-store/credential-keys';
import { openMcpGrant } from '../../credential-store/storage/credential-cipher';
import { McpGrants } from '../../credential-store/storage/mcp-grants';
import { StoredCredentialRepository } from '../../credential-store/storage/stored-credential.repository';
import type { McpFetchFunction } from '../egress/mcp-fetch';
import { grantStoreOver } from '../../testing/mcp-grant-store-fixture';

const ring = parseCredentialKeys([Buffer.alloc(32, 11).toString('base64')]);

const KEY = {
  resource: 'https://refresh.test/mcp',
  issuer: 'https://auth.refresh.test',
};

const grant = {
  accessToken: 'access-token-AAAAAAAAAAAAAAAA',
  refreshToken: 'refresh-token-BBBBBBBBBBBBBBB',
  tokenType: 'Bearer',
  ...KEY,
  tokenEndpoint: 'https://auth.refresh.test/token',
  clientId: 'client-1',
  tokenEndpointAuthMethod: 'none',
} as const;

describe('McpGrantStore against the stored_credentials table', () => {
  let sql: ReturnType<typeof postgres>;
  let repository: StoredCredentialRepository;

  beforeAll(() => {
    sql = postgres(z.string().min(1).parse(process.env.POSTGRES_URL), {
      max: 6,
    });
    repository = new StoredCredentialRepository(drizzle({ client: sql }));
  });

  afterEach(async () => {
    await sql.begin(async (tx) => {
      await tx`select set_config('app.credential_system', '1', true)`;
      await tx`delete from stored_credentials where service = 'mcp'`;
    });
  });

  afterAll(async () => {
    await sql.end();
  });

  function processOf(
    tokenRequests: Array<string>,
    answer: () => Response,
    hold: Promise<void> = Promise.resolve(),
  ) {
    const send: McpFetchFunction = async (url) => {
      tokenRequests.push(String(url));
      await hold;

      return answer();
    };

    const { store: access } = grantStoreOver(repository, send, {
      ring,
      waitMs: 5000,
    });

    return { access };
  }

  const refreshed = () =>
    new Response(
      JSON.stringify({
        access_token: 'access-token-NEWNEWNEWNEW',
        token_type: 'Bearer',
        expires_in: 3600,
      }),
      { status: 200 },
    );

  it('Two processes need a refresh together: the token endpoint gets one request', async () => {
    await new McpGrants(repository, ring).save(
      grant,
      new Date(Date.now() + 30_000),
      null,
    );
    const tokenRequests: Array<string> = [];
    const gate = Promise.withResolvers<void>();
    const leases = vi.spyOn(repository, 'takeRefreshLease');
    const first = processOf(tokenRequests, refreshed, gate.promise);
    const second = processOf(tokenRequests, refreshed);

    const held = first.access.current(KEY);
    let waiting: ReturnType<typeof second.access.current> | undefined;

    try {
      // The first exchange is in flight, its answer held.
      await vi.waitFor(() => expect(tokenRequests).toHaveLength(1));
      waiting = second.access.current(KEY);

      // The second process reads the expiring version and is refused the lease.
      await vi.waitFor(() =>
        expect(leases.mock.calls.length).toBeGreaterThanOrEqual(2),
      );
      await expect(leases.mock.results[1]?.value).resolves.toBeUndefined();
    } finally {
      gate.resolve();
      await Promise.allSettled([held, waiting]);
      leases.mockRestore();
    }

    const [a, b] = await Promise.all([held, waiting]);

    expect(tokenRequests).toStrictEqual(['https://auth.refresh.test/token']);
    expect(a.accessToken).toBe('access-token-NEWNEWNEWNEW');
    expect(b?.accessToken).toBe('access-token-NEWNEWNEWNEW');
    expect(a.generation).toBe(1);
  });

  it('A refresh with an unknown outcome needs a login and is never sent again', async () => {
    await new McpGrants(repository, ring).save(
      grant,
      new Date(Date.now() + 30_000),
      null,
    );
    const tokenRequests: Array<string> = [];

    const process = processOf(
      tokenRequests,
      () => new Response('busy', { status: 503 }),
    );

    await expect(process.access.current(KEY)).rejects.toMatchObject({
      reason: 'needs_login',
    });
    await expect(process.access.current(KEY)).rejects.toMatchObject({
      reason: 'needs_login',
    });

    expect(tokenRequests).toHaveLength(1);

    const row = await repository.findInstallationGrant({
      resource: 'https://refresh.test/mcp',
      issuer: 'https://auth.refresh.test',
    });

    expect(row).toMatchObject({ status: 'needs_login', grantGeneration: 1 });
  });

  it('A scope challenge while a peer refreshes writes nothing and leaves its exchange alone', async () => {
    await new McpGrants(repository, ring).save(
      grant,
      new Date(Date.now() + 30_000),
      null,
    );

    const row = await repository.findInstallationGrant({
      resource: 'https://refresh.test/mcp',
      issuer: 'https://auth.refresh.test',
    });

    const tokenRequests: Array<string> = [];
    const gate = Promise.withResolvers<void>();
    const refreshing = processOf(tokenRequests, refreshed, gate.promise);
    const challenged = processOf([], refreshed);

    const started = refreshing.access.current(KEY);

    try {
      await vi.waitFor(() => expect(tokenRequests).toHaveLength(1));

      // The peer has an exchange in flight at this version.
      const carried = {
        id: row?.id ?? '',
        ownerUserId: null,
        version: row?.version ?? 0,
        generation: 1,
        accessToken: grant.accessToken,
        refreshable: true,
      };

      // The write is refused and reported, so the caller can meet the challenge again.
      await expect(
        challenged.access.recordChallengeScope(carried, 'write'),
      ).resolves.toBe(false);
    } finally {
      // Release the held answer even when a step failed; that failure stays the one reported.
      gate.resolve();
      await Promise.allSettled([started]);
    }

    const stored = await started;

    expect(stored.accessToken).toBe('access-token-NEWNEWNEWNEW');

    const after = await repository.findInstallationGrant({
      resource: 'https://refresh.test/mcp',
      issuer: 'https://auth.refresh.test',
    });

    expect(after).toMatchObject({
      status: 'active',
      grantGeneration: 1,
      version: 2,
    });
    expect(
      after && openMcpGrant(ring, after, after).challengeScope,
    ).toBeUndefined();
  });
});
