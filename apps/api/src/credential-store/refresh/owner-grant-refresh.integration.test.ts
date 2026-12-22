/**
 * The shipped refresh rules on an owner MCP grant, against the real database:
 * every lease, marker, and conditional write runs on the lane of the grant's
 * holder, and another owner's process reaches none of them (T8, T9).
 */
import { randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

import { drizzle } from 'drizzle-orm/postgres-js';
import postgres, { type Sql } from 'postgres';
import { vi } from 'vitest';
import { z } from 'zod';

import { grantSecret } from '../../testing/mcp-grant-fixtures';
import { insertOwnerGrant, insertUser } from '../../testing/owner-grant-rows';
import {
  CredentialUnusableError,
  DEFAULT_CREDENTIAL_REFRESH_OPTIONS,
} from '../credential-refresh-options';
import { parseCredentialKeys } from '../credential-keys';
import {
  openMcpGrant,
  type McpGrantSecret,
} from '../storage/credential-cipher';
import { OwnerGrantRepository } from '../storage/owner-grant.repository';
import { OwnerMcpGrants } from '../storage/owner-mcp-grants';
import {
  StoredCredentialRepository,
  type StoredCredentialRow,
} from '../storage/stored-credential.repository';
import { GrantRefresher, type GrantExchange } from './grant-refresher';

const ring = parseCredentialKeys([randomBytes(32).toString('base64')]);

const OPTIONS = {
  ...DEFAULT_CREDENTIAL_REFRESH_OPTIONS,
  waitMs: 5000,
  pollMs: 10,
  writeRetryMs: 200,
};

const REFRESHED: GrantExchange<McpGrantSecret> = {
  outcome: 'refreshed',
  secret: grantSecret({ accessToken: 'access-token-NEWNEWNEWNEWNEW' }),
  expiresAt: new Date(Date.now() + 3_600_000),
  accountLabel: null,
};

describe('owner grant refresh', () => {
  let sql: Sql;
  let repository: StoredCredentialRepository;
  let owners: OwnerMcpGrants;
  let ownerA = '';
  let ownerB = '';

  function refresher(
    processName: string,
    exchange: (
      secret: McpGrantSecret,
    ) => Promise<GrantExchange<McpGrantSecret>>,
    discard?: (answer: McpGrantSecret) => void,
  ) {
    return new GrantRefresher<McpGrantSecret, string>({
      repository,
      options: OPTIONS,
      ring,
      owner: processName,
      openCurrent: (_name, row) => ({
        expiresAt: row.expiresAt,
        secrets: openMcpGrant(ring, row, row),
      }),
      exchange,
      result: (_saved, secret) => secret.accessToken,
      ...(discard !== undefined && { discard }),
    });
  }

  /** An owner grant of A, read on A's lane as its caller reads it. */
  async function grantOfA(): Promise<StoredCredentialRow> {
    const id = await insertOwnerGrant(sql, {
      ownerUserId: ownerA,
      ring,
      secret: grantSecret(),
    });

    const row = await repository.findById(id, { ownerUserId: ownerA });

    if (row === undefined) throw new Error('the owner grant was not stored');

    return row;
  }

  const refreshOf = (
    instance: GrantRefresher<McpGrantSecret, string>,
    row: StoredCredentialRow,
  ) =>
    instance.refreshSingleFlight({
      name: 'mcp grant',
      row,
      secrets: openMcpGrant(ring, row, row),
    });

  beforeAll(async () => {
    sql = postgres(z.string().min(1).parse(process.env.POSTGRES_URL), {
      max: 6,
    });
    const db = drizzle({ client: sql });
    repository = new StoredCredentialRepository(db);
    owners = new OwnerMcpGrants(new OwnerGrantRepository(db), ring);
    ownerA = await insertUser(sql, 'refresh-owner-a');
    ownerB = await insertUser(sql, 'refresh-owner-b');
  });

  afterEach(async () => {
    for (const grant of await owners.list(ownerA)) {
      await owners.remove(ownerA, grant.id);
    }
  });

  afterAll(async () => {
    if (sql) {
      await sql`DELETE FROM users WHERE id IN (${ownerA}, ${ownerB})`;
      await sql.end();
    }
  });

  it('the process of owner B, or the system lane, cannot take the lease of A', async () => {
    const row = await grantOfA();

    const lease = {
      id: row.id,
      version: row.version,
      owner: 'process-b',
      leaseMs: 60_000,
    };

    await expect(
      repository.takeRefreshLease(lease, { ownerUserId: ownerB }),
    ).resolves.toBeUndefined();
    await expect(repository.takeRefreshLease(lease)).resolves.toBeUndefined();
    await expect(
      repository.markNeedsLogin(
        { id: row.id, expectedVersion: row.version },
        { ownerUserId: ownerB },
      ),
    ).resolves.toBeUndefined();
    await expect(
      repository.findById(row.id, { ownerUserId: ownerB }),
    ).resolves.toBeUndefined();

    await expect(
      repository.takeRefreshLease(
        { ...lease, owner: 'process-a' },
        { ownerUserId: ownerA },
      ),
    ).resolves.toMatchObject({ id: row.id, refreshOwner: 'process-a' });
  });

  it('Two processes need a refresh together: one exchange, and both get its token', async () => {
    const row = await grantOfA();
    const exchanged: Array<string> = [];

    const exchange = async (secret: McpGrantSecret) => {
      exchanged.push(secret.refreshToken ?? '');
      await sleep(150);

      return REFRESHED;
    };

    const tokens = await Promise.all([
      refreshOf(refresher('process-1', exchange), row),
      refreshOf(refresher('process-2', exchange), row),
    ]);

    expect(exchanged).toHaveLength(1);
    expect(tokens).toEqual([
      'access-token-NEWNEWNEWNEWNEW',
      'access-token-NEWNEWNEWNEWNEW',
    ]);

    const stored = await repository.findById(row.id, { ownerUserId: ownerA });

    expect(stored).toMatchObject({
      status: 'active',
      version: row.version + 1,
      grantGeneration: row.grantGeneration,
      refreshOwner: null,
      exchangeVersion: null,
    });
    expect(stored && openMcpGrant(ring, stored, stored).accessToken).toBe(
      'access-token-NEWNEWNEWNEWNEW',
    );
  });

  it('An unknown outcome needs a login', async () => {
    const row = await grantOfA();

    await expect(
      refreshOf(
        refresher('process-1', () => Promise.resolve({ outcome: 'unknown' })),
        row,
      ),
    ).rejects.toThrow(new CredentialUnusableError('mcp grant', 'needs_login'));

    await expect(
      repository.findById(row.id, { ownerUserId: ownerA }),
    ).resolves.toMatchObject({ status: 'needs_login', exchangeVersion: null });
    await expect(owners.list(ownerA)).resolves.toMatchObject([
      { id: row.id, state: 'needs login' },
    ]);
  });

  it('Disconnect of a grant during a refresh stores nothing and discards the answer', async () => {
    const row = await grantOfA();
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const discard = vi.fn<(answer: McpGrantSecret) => void>();

    const refresh = refreshOf(
      refresher(
        'process-1',
        async () => {
          started.resolve();
          await release.promise;

          return REFRESHED;
        },
        discard,
      ),
      row,
    );

    await started.promise;
    await expect(owners.remove(ownerA, row.id)).resolves.toMatchObject({
      deleted: true,
    });
    release.resolve();

    await expect(refresh).rejects.toThrow(
      new CredentialUnusableError('mcp grant', 'not_stored'),
    );
    expect(discard).toHaveBeenCalledWith(
      expect.objectContaining({ accessToken: 'access-token-NEWNEWNEWNEWNEW' }),
      expect.anything(),
    );
    await expect(owners.list(ownerA)).resolves.toEqual([]);
  });
});
