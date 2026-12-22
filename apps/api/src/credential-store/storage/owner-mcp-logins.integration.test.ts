/**
 * The owner login store against the real database with forced RLS
 * (add-owner-mcp-oauth D6, C1, L8, T22): the login row, its claim, the final
 * write of the grant and the binding, and the fences of a grant disconnect.
 */
import { randomBytes } from 'node:crypto';

import { drizzle } from 'drizzle-orm/postgres-js';
import postgres, { type Sql } from 'postgres';
import { z } from 'zod';

import {
  GRANT_ISSUER,
  GRANT_RESOURCE,
  grantSecret,
} from '../../testing/mcp-grant-fixtures';
import { asOwner, insertUser } from '../../testing/owner-grant-rows';
import { parseCredentialKeys } from '../credential-keys';
import { OwnerGrantRepository } from './owner-grant.repository';
import { OwnerMcpGrants } from './owner-mcp-grants';
import {
  OwnerMcpLogins,
  hashLoginState,
  type OwnerLoginStart,
} from './owner-mcp-logins';
import { OwnerMcpServers } from './owner-mcp-servers';

const ROOT_A = { machine: 'devl', rootPath: '/srv/a' };
const ROOT_B = { machine: 'devl', rootPath: '/srv/b' };
const DIGEST = { digest: 'd'.repeat(64), keyId: 'unused' };

describe('owner MCP logins against the database', () => {
  let sql: Sql;
  let logins: OwnerMcpLogins;
  let grants: OwnerMcpGrants;
  let servers: OwnerMcpServers;
  const ring = parseCredentialKeys([randomBytes(32).toString('base64')]);
  const owners: Array<string> = [];

  async function owner(tag: string): Promise<string> {
    const id = await insertUser(sql, tag);
    owners.push(id);

    return id;
  }

  function startInput(
    ownerUserId: string,
    state: string,
    overrides: Partial<OwnerLoginStart> = {},
  ): OwnerLoginStart {
    return {
      ownerUserId,
      state,
      serverName: 'docs',
      resource: GRANT_RESOURCE,
      issuer: GRANT_ISSUER,
      issuerMetadata: {
        issuer: GRANT_ISSUER,
        authorization_endpoint: 'https://auth.example/authorize',
        token_endpoint: 'https://auth.example/token',
        response_types_supported: ['code'],
      },
      client: {
        source: 'document',
        clientId: 'client-1',
        redirectUri: 'https://stead.example/oauth/mcp/callback',
        tokenEndpointAuthMethod: 'none',
      },
      codeVerifier: `verifier-${state}`,
      digest: DIGEST,
      target: ROOT_A,
      expiresAt: new Date(Date.now() + 600_000),
      ...overrides,
    };
  }

  /** Starts, claims, and finishes one login; returns the grant id. */
  async function login(ownerUserId: string, state: string, target = ROOT_A) {
    await logins.start(startInput(ownerUserId, state, { target }));
    const claimed = await logins.claim(ownerUserId, state);

    if (claimed === undefined) throw new Error('no login to claim');

    const written = await logins.finish(ownerUserId, {
      loginId: claimed.id,
      grant: grantSecret({ accessToken: `access-${state}` }),
      expiresAt: null,
      fence: claimed.fence,
      binding: { ...target, serverName: 'docs', digest: DIGEST },
    });

    if (written === 'login_gone' || written === 'store_conflict') {
      throw new Error(written);
    }

    return written.grantId;
  }

  const rowsOf = (ownerUserId: string) =>
    asOwner(sql, ownerUserId, async (tx) => ({
      logins: await tx<
        Array<{ state_hash: string; claimed: boolean }>
      >`select state_hash, claimed_at is not null as claimed from mcp_oauth_logins order by created_at`,
      bindings: await tx<
        Array<{ root_path: string }>
      >`select root_path from mcp_grant_bindings order by root_path`,
      grants: await tx<
        Array<{ id: string; grant_generation: number }>
      >`select id, grant_generation from stored_credentials where owner_user_id is not null`,
    }));

  beforeAll(() => {
    sql = postgres(z.string().min(1).parse(process.env.POSTGRES_URL), {
      max: 4,
    });
    const db = drizzle({ client: sql });
    logins = new OwnerMcpLogins(db, ring);
    servers = new OwnerMcpServers(db, ring);
    grants = new OwnerMcpGrants(new OwnerGrantRepository(db), ring);
  });

  afterAll(async () => {
    if (sql) {
      if (owners.length > 0) {
        await sql`DELETE FROM users WHERE id IN ${sql(owners)}`;
      }

      await sql.end();
    }
  });

  it('The state is stored as a hash', async () => {
    const ownerA = await owner('login-hash');
    await logins.start(startInput(ownerA, 'o.state-1'));

    const stored = await asOwner(
      sql,
      ownerA,
      (tx) =>
        tx<
          Array<{ row: string }>
        >`select row_to_json(l)::text as row from mcp_oauth_logins l`,
    );

    expect(stored).toHaveLength(1);
    expect(stored[0]?.row).toContain(hashLoginState('o.state-1'));
    expect(stored[0]?.row).not.toContain('o.state-1');
    expect(stored[0]?.row).not.toContain('verifier-o.state-1');
  });

  it('A start deletes the expired logins of its owner only', async () => {
    const ownerA = await owner('login-expiry-a');
    const ownerB = await owner('login-expiry-b');
    const past = new Date(Date.now() - 1000);
    await logins.start(startInput(ownerA, 'o.old-a', { expiresAt: past }));
    await logins.start(startInput(ownerB, 'o.old-b', { expiresAt: past }));

    await logins.start(startInput(ownerA, 'o.new-a'));

    expect((await rowsOf(ownerA)).logins).toEqual([
      { state_hash: hashLoginState('o.new-a'), claimed: false },
    ]);
    expect((await rowsOf(ownerB)).logins).toHaveLength(1);
  });

  it('A login that starts with a grant records its row id and generation', async () => {
    const ownerA = await owner('login-fence');
    const grantId = await login(ownerA, 'o.first');

    await logins.start(startInput(ownerA, 'o.second'));
    const claimed = await logins.claim(ownerA, 'o.second');

    expect(claimed?.fence).toEqual({ id: grantId, generation: 1 });
    expect(claimed?.codeVerifier).toBe('verifier-o.second');
  });

  it('A claim succeeds once, and another owner claims nothing', async () => {
    const ownerA = await owner('login-claim-a');
    const ownerB = await owner('login-claim-b');
    await logins.start(startInput(ownerA, 'o.once'));

    await expect(logins.claim(ownerB, 'o.once')).resolves.toBeUndefined();
    expect((await rowsOf(ownerA)).logins).toEqual([
      { state_hash: hashLoginState('o.once'), claimed: false },
    ]);

    await expect(logins.claim(ownerA, 'o.once')).resolves.toBeDefined();
    await expect(logins.claim(ownerA, 'o.once')).resolves.toBeUndefined();
  });

  it('A Workspace login stores the grant and the binding and deletes its row', async () => {
    const ownerA = await owner('login-finish');

    const grantId = await login(ownerA, 'o.finish');

    expect(await rowsOf(ownerA)).toEqual({
      logins: [],
      bindings: [{ root_path: ROOT_A.rootPath }],
      grants: [{ id: grantId, grant_generation: 1 }],
    });
  });

  describe('the login of a declaration', () => {
    const declare = async (
      ownerUserId: string,
      name: string,
      url = GRANT_RESOURCE,
      mode: 'oauth' | 'none' = 'oauth',
    ) => {
      const saved = await servers.create(ownerUserId, {
        name,
        url,
        mode,
      });

      if (!('row' in saved)) throw new Error(saved.failure);

      return saved.row;
    };

    const keysOf = async (ownerUserId: string) =>
      (await servers.list(ownerUserId)).map(({ name, resource, issuer }) => [
        name,
        resource,
        issuer,
      ]);

    /** Starts and finishes a login that has no target, as Settings starts it. */
    const declaredLogin = async (ownerUserId: string, state: string) => {
      const { target: _none, ...input } = startInput(ownerUserId, state);

      await logins.start(input);
      const claimed = await logins.claim(ownerUserId, state);

      if (claimed === undefined) throw new Error('no login to claim');

      return logins.finish(ownerUserId, {
        loginId: claimed.id,
        grant: grantSecret({ accessToken: `access-${state}` }),
        expiresAt: null,
        fence: claimed.fence,
        declaration: { name: 'docs', url: GRANT_RESOURCE },
      });
    };

    it('records the grant key on each declaration of the URL, for this owner only', async () => {
      const ownerA = await owner('login-declared-a');
      const ownerB = await owner('login-declared-b');

      // A declaration without OAuth uses no grant, so it records and lends no key.
      await declare(ownerA, 'open', GRANT_RESOURCE, 'none');
      await declare(ownerA, 'docs');
      await declare(ownerA, 'same');
      await declare(ownerA, 'other', 'https://other.example/mcp');
      await declare(ownerB, 'docs');

      await expect(
        declaredLogin(ownerA, `o.${ownerA}`),
      ).resolves.toHaveProperty('grantId');
      await declare(ownerA, 'later');

      await expect(keysOf(ownerA)).resolves.toEqual([
        ['open', null, null],
        ['docs', GRANT_RESOURCE, GRANT_ISSUER],
        ['same', GRANT_RESOURCE, GRANT_ISSUER],
        ['other', null, null],
        ['later', GRANT_RESOURCE, GRANT_ISSUER],
      ]);
      await expect(keysOf(ownerB)).resolves.toEqual([['docs', null, null]]);
      expect((await rowsOf(ownerA)).bindings).toEqual([]);
    });

    it('stores no grant when the declaration is gone, and rolls the login back', async () => {
      const ownerA = await owner('login-declared-gone');

      await expect(declaredLogin(ownerA, `o.${ownerA}`)).resolves.toBe(
        'store_conflict',
      );
      expect((await rowsOf(ownerA)).grants).toEqual([]);
    });
  });

  it('A second login replaces the grant with a new generation', async () => {
    const ownerA = await owner('login-replace');
    const first = await login(ownerA, 'o.r1');

    await expect(login(ownerA, 'o.r2')).resolves.toBe(first);
    expect((await rowsOf(ownerA)).grants).toEqual([
      { id: first, grant_generation: 2 },
    ]);
  });

  it('A disconnect during an owner login stores no grant', async () => {
    const ownerA = await owner('login-disconnect');
    const grantId = await login(ownerA, 'o.before');
    await logins.start(startInput(ownerA, 'o.during'));
    const claimed = await logins.claim(ownerA, 'o.during');

    if (claimed === undefined) throw new Error('no login to claim');

    await expect(grants.remove(ownerA, grantId)).resolves.toMatchObject({
      deleted: true,
    });

    await expect(
      logins.finish(ownerA, {
        loginId: claimed.id,
        grant: grantSecret(),
        expiresAt: null,
        fence: claimed.fence,
        binding: { ...ROOT_A, serverName: 'docs', digest: DIGEST },
      }),
    ).resolves.toBe('login_gone');
    expect(await rowsOf(ownerA)).toEqual({
      logins: [],
      bindings: [],
      grants: [],
    });
  });

  it('A disconnect with no grant cancels the login', async () => {
    const ownerA = await owner('login-cancel');
    await logins.start(startInput(ownerA, 'o.first-no-grant'));
    const grantId = await login(ownerA, 'o.second-stores');

    await grants.remove(ownerA, grantId);

    await expect(
      logins.claim(ownerA, 'o.first-no-grant'),
    ).resolves.toBeUndefined();
    expect((await rowsOf(ownerA)).grants).toEqual([]);
  });

  it('A grant disconnect removes every binding of its key', async () => {
    const ownerA = await owner('login-bindings');
    await login(ownerA, 'o.root-a', ROOT_A);
    const grantId = await login(ownerA, 'o.root-b', ROOT_B);
    await logins.start(startInput(ownerA, 'o.pending'));

    expect((await rowsOf(ownerA)).bindings).toHaveLength(2);

    await grants.remove(ownerA, grantId);

    expect(await rowsOf(ownerA)).toEqual({
      logins: [],
      bindings: [],
      grants: [],
    });
  });

  it('A login whose grant changed since its start writes nothing', async () => {
    const ownerA = await owner('login-conflict');
    await logins.start(startInput(ownerA, 'o.stale'));
    const stale = await logins.claim(ownerA, 'o.stale');

    if (stale === undefined) throw new Error('no login to claim');

    const grantId = await login(ownerA, 'o.newer', ROOT_B);

    await expect(
      logins.finish(ownerA, {
        loginId: stale.id,
        grant: grantSecret({ accessToken: 'stale-access' }),
        expiresAt: null,
        fence: stale.fence,
        binding: { ...ROOT_A, serverName: 'docs', digest: DIGEST },
      }),
    ).resolves.toBe('store_conflict');

    const rows = await rowsOf(ownerA);

    expect(rows.grants).toEqual([{ id: grantId, grant_generation: 1 }]);
    expect(rows.bindings).toEqual([{ root_path: ROOT_B.rootPath }]);
    // The rolled-back write kept the claimed row; the completion discards it.
    expect(rows.logins).toEqual([
      { state_hash: hashLoginState('o.stale'), claimed: true },
    ]);

    await logins.discard(ownerA, stale.id);
    expect((await rowsOf(ownerA)).logins).toEqual([]);
  });

  it('Another owner cannot discard, finish, or find the binding of a login of A', async () => {
    const ownerA = await owner('login-cross-a');
    const ownerB = await owner('login-cross-b');
    await logins.start(startInput(ownerA, 'o.cross'));
    const claimed = await logins.claim(ownerA, 'o.cross');

    if (claimed === undefined) throw new Error('no login to claim');

    await logins.discard(ownerB, claimed.id);

    await expect(
      logins.finish(ownerB, {
        loginId: claimed.id,
        grant: grantSecret(),
        expiresAt: null,
        fence: null,
      }),
    ).resolves.toBe('login_gone');
    expect((await rowsOf(ownerA)).logins).toHaveLength(1);
    expect((await rowsOf(ownerB)).grants).toEqual([]);

    await login(ownerA, 'o.cross-bound');

    const [binding] = await asOwner(
      sql,
      ownerA,
      (tx) => tx<Array<{ id: string }>>`select id from mcp_grant_bindings`,
    );

    await expect(
      logins.binding(ownerB, binding?.id ?? ''),
    ).resolves.toBeUndefined();
    await expect(
      logins.binding(ownerA, binding?.id ?? ''),
    ).resolves.toMatchObject({ serverName: 'docs', ...ROOT_A });
  });
});
