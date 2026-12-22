/**
 * Grant bindings against the real database with forced RLS
 * (add-owner-mcp-oauth D6, D8, L10, T8, T22, T25): the binding disconnect
 * fences pending logins, a confirmation replaces earlier bindings, another
 * owner reaches no binding, and the purge of a removed key keeps a binding.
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
import {
  asOwner,
  insertOwnerGrant,
  insertUser,
} from '../../testing/owner-grant-rows';
import { parseCredentialKeys } from '../credential-keys';
import { purgeKeyIds } from './credential-lane';
import { OwnerGrantRepository } from './owner-grant.repository';
import { OwnerMcpBindings } from './owner-mcp-bindings';
import { OwnerMcpGrants } from './owner-mcp-grants';
import { OwnerMcpLogins, type OwnerLoginStart } from './owner-mcp-logins';

const ROOT = { machine: 'devl', rootPath: '/srv/work' };

/** Waits until `count` statements of this database wait on a lock of a grant row. */
async function waitForGrantLockWaits(sql: Sql, count: number): Promise<void> {
  for (let tries = 0; tries < 200; tries += 1) {
    const [row] = await sql<Array<{ waiting: number }>>`
      select count(*)::int as waiting from pg_stat_activity
       where datname = current_database() and wait_event_type = 'Lock'
         and query ilike '%stored_credentials%'`;

    if ((row?.waiting ?? 0) >= count) return;

    await new Promise((resolve) => setTimeout(resolve, 25));
  }

  throw new Error(`fewer than ${count} statements waited on the grant lock`);
}

const KEY = { resource: GRANT_RESOURCE, issuer: GRANT_ISSUER };

describe('grant bindings against the database', () => {
  let sql: Sql;
  let bindings: OwnerMcpBindings;
  let logins: OwnerMcpLogins;
  const ring = parseCredentialKeys([randomBytes(32).toString('base64')]);
  const owners: Array<string> = [];

  /** An owner who holds a grant of KEY, as a confirmation needs. */
  async function owner(tag: string): Promise<string> {
    const id = await insertUser(sql, tag);
    owners.push(id);

    await insertOwnerGrant(sql, {
      ownerUserId: id,
      ring,
      secret: grantSecret(),
    });

    return id;
  }

  const digest = (value: string, keyId = 'key-1') => ({
    digest: value.repeat(64),
    keyId,
  });

  function startInput(
    ownerUserId: string,
    state: string,
    keyId = 'key-1',
  ): OwnerLoginStart {
    return {
      ownerUserId,
      state,
      serverName: 'docs',
      resource: GRANT_RESOURCE,
      issuer: GRANT_ISSUER,
      issuerMetadata: {
        issuer: GRANT_ISSUER,
        authorization_endpoint: `${GRANT_ISSUER}/authorize`,
        token_endpoint: `${GRANT_ISSUER}/token`,
        response_types_supported: ['code'],
      },
      client: {
        source: 'document',
        clientId: 'client-1',
        redirectUri: 'https://stead.example/oauth/mcp/callback',
        tokenEndpointAuthMethod: 'none',
      },
      codeVerifier: 'verifier',
      digest: digest('d', keyId),
      target: ROOT,
      expiresAt: new Date(Date.now() + 600_000),
    };
  }

  const confirm = (
    ownerUserId: string,
    value = 'a',
    superseded: Array<string> = [],
  ) =>
    bindings.confirm(
      ownerUserId,
      { ...ROOT, serverName: 'docs', key: KEY, digest: digest(value) },
      () => superseded,
    );

  /** The bindings of `ownerUserId` at one root of ROOT's Machine, oldest first. */
  const bindingsAt = (ownerUserId: string, rootPath = ROOT.rootPath) =>
    asOwner(
      sql,
      ownerUserId,
      (tx) => tx<
        Array<{
          id: string;
          machine: string;
          rootPath: string;
          serverName: string;
          resource: string;
        }>
      >`select id, machine, root_path as "rootPath", server_name as "serverName", resource
          from mcp_grant_bindings
          where machine = ${ROOT.machine} and root_path = ${rootPath}
          order by created_at`,
    );

  const rowsOf = (ownerUserId: string) =>
    asOwner(sql, ownerUserId, async (tx) => ({
      bindings: await tx<
        Array<{ id: string; definition_digest: string }>
      >`select id, definition_digest from mcp_grant_bindings order by created_at`,
      logins: await tx<Array<{ id: string }>>`select id from mcp_oauth_logins`,
    }));

  beforeAll(() => {
    sql = postgres(z.string().min(1).parse(process.env.POSTGRES_URL), {
      max: 4,
    });
    const db = drizzle({ client: sql });
    bindings = new OwnerMcpBindings(db);
    logins = new OwnerMcpLogins(db, ring);
  });

  afterAll(async () => {
    if (sql) {
      if (owners.length > 0) {
        await sql`DELETE FROM users WHERE id IN ${sql(owners)}`;
      }

      await sql.end();
    }
  });

  it('A Workspace login stores a binding for its target', async () => {
    const ownerA = await owner('bind-target');
    await confirm(ownerA);

    await expect(bindingsAt(ownerA)).resolves.toMatchObject([
      { ...ROOT, serverName: 'docs', resource: GRANT_RESOURCE },
    ]);
    await expect(bindingsAt(ownerA, '/srv/other')).resolves.toEqual([]);
  });

  it('A confirmation replaces the bindings it supersedes and keeps an equal one', async () => {
    const ownerA = await owner('bind-replace');
    await confirm(ownerA, 'a');
    const [old] = await bindingsAt(ownerA);

    await confirm(ownerA, 'b', [old?.id ?? '']);
    await confirm(ownerA, 'b');

    const { bindings: rows } = await rowsOf(ownerA);

    expect(rows.map((row) => row.definition_digest)).toEqual(['b'.repeat(64)]);
    expect(rows[0]?.id).not.toBe(old?.id);
  });

  it('A disconnect deletes a pending login, and its later callback stores nothing', async () => {
    const ownerA = await owner('bind-pending');
    await confirm(ownerA);
    await logins.start(startInput(ownerA, 'o.pending'));
    const claimed = await logins.claim(ownerA, 'o.pending');
    const [binding] = await bindingsAt(ownerA);

    await expect(bindings.disconnect(ownerA, binding?.id ?? '')).resolves.toBe(
      true,
    );

    await expect(
      logins.finish(ownerA, {
        loginId: claimed?.id ?? '',
        grant: grantSecret(),
        expiresAt: null,
        fence: null,
        binding: { ...ROOT, serverName: 'docs', digest: digest('d') },
      }),
    ).resolves.toBe('login_gone');
    expect(await rowsOf(ownerA)).toEqual({ bindings: [], logins: [] });
  });

  it('A disconnect deletes a login with a digest under a newer key', async () => {
    const ownerA = await owner('bind-newer-key');
    await confirm(ownerA);
    await logins.start(startInput(ownerA, 'o.newer', 'key-2'));
    const [binding] = await bindingsAt(ownerA);

    await bindings.disconnect(ownerA, binding?.id ?? '');

    await expect(logins.claim(ownerA, 'o.newer')).resolves.toBeUndefined();
  });

  it('A disconnect after completion removes the binding', async () => {
    const ownerA = await owner('bind-after');
    await logins.start(startInput(ownerA, 'o.after'));
    const claimed = await logins.claim(ownerA, 'o.after');

    await logins.finish(ownerA, {
      loginId: claimed?.id ?? '',
      grant: grantSecret(),
      expiresAt: null,
      fence: claimed?.fence ?? null,
      binding: { ...ROOT, serverName: 'docs', digest: digest('d') },
    });

    const [binding] = await bindingsAt(ownerA);

    await bindings.disconnect(ownerA, binding?.id ?? '');
    expect((await rowsOf(ownerA)).bindings).toEqual([]);
  });

  it('Another owner cannot find, disconnect, or replace a binding of A', async () => {
    const ownerA = await owner('bind-cross-a');
    const ownerB = await owner('bind-cross-b');
    await confirm(ownerA);
    const [binding] = await bindingsAt(ownerA);

    await expect(bindingsAt(ownerB)).resolves.toEqual([]);
    await expect(bindings.disconnect(ownerB, binding?.id ?? '')).resolves.toBe(
      false,
    );
    await bindings.confirm(
      ownerB,
      { ...ROOT, serverName: 'docs', key: KEY, digest: digest('c') },
      () => [binding?.id ?? ''],
    );

    expect((await rowsOf(ownerA)).bindings).toEqual([
      { id: binding?.id, definition_digest: 'a'.repeat(64) },
    ]);
  });

  it('The bindings of one entry are found by name, and another owner finds none of A (T8)', async () => {
    const ownerA = await owner('bind-entry-a');
    const ownerB = await owner('bind-entry-b');
    await confirm(ownerA);

    await expect(bindings.ofEntry(ownerA, ROOT, 'docs')).resolves.toMatchObject(
      [{ ...ROOT, serverName: 'docs' }],
    );
    await expect(bindings.ofEntry(ownerA, ROOT, 'other')).resolves.toEqual([]);
    await expect(
      bindings.ofEntry(ownerA, { ...ROOT, rootPath: '/srv/other' }, 'docs'),
    ).resolves.toEqual([]);
    await expect(bindings.ofEntry(ownerB, ROOT, 'docs')).resolves.toEqual([]);
  });

  it('An owner lists only their own bindings (T8)', async () => {
    const ownerA = await owner('bind-list-a');
    const ownerB = await owner('bind-list-b');
    await confirm(ownerA);

    await expect(bindings.list(ownerA)).resolves.toMatchObject([
      { ...ROOT, serverName: 'docs', ownerUserId: ownerA },
    ]);
    await expect(bindings.list(ownerB)).resolves.toEqual([]);
  });

  it('A purge keeps the binding of a purged grant', async () => {
    const ownerA = await insertUser(sql, 'bind-purge');
    owners.push(ownerA);

    const removedRing = parseCredentialKeys([
      randomBytes(32).toString('base64'),
    ]);

    await insertOwnerGrant(sql, {
      ownerUserId: ownerA,
      ring: removedRing,
      secret: grantSecret(),
    });
    await expect(confirm(ownerA)).resolves.toBe(true);

    await purgeKeyIds(drizzle({ client: sql }), {
      missingKeyIds: [removedRing.primary?.id ?? ''],
      confirm: true,
    });

    const grants = await asOwner(
      sql,
      ownerA,
      (tx) => tx`select id from stored_credentials`,
    );

    expect(grants).toHaveLength(0);
    expect((await rowsOf(ownerA)).bindings).toHaveLength(1);
  });

  it('A confirmation without a grant of its key writes no binding', async () => {
    const ownerA = await insertUser(sql, 'bind-no-grant');
    owners.push(ownerA);

    await expect(confirm(ownerA)).resolves.toBe(false);
    expect((await rowsOf(ownerA)).bindings).toEqual([]);
  });

  it('A grant disconnect waits for a confirmation and then removes its binding', async () => {
    const ownerA = await owner('bind-race');
    const db = drizzle({ client: sql });
    const grants = new OwnerMcpGrants(new OwnerGrantRepository(db), ring);

    const [grant] = await asOwner(
      sql,
      ownerA,
      (tx) => tx<Array<{ id: string }>>`select id from stored_credentials`,
    );

    let disconnect: Promise<unknown> = Promise.resolve();

    // The confirmation holds its share lock while the disconnect starts.
    await asOwner(sql, ownerA, async (tx) => {
      await tx`select id from stored_credentials where id = ${grant?.id ?? ''} for share`;

      disconnect = grants.remove(ownerA, grant?.id ?? '');

      // Give the disconnect time to reach the grant lock.
      await new Promise((resolve) => setTimeout(resolve, 300));

      await tx`INSERT INTO mcp_grant_bindings
          (owner_user_id, machine, root_path, server_name, resource, issuer, definition_digest, digest_key_id)
        VALUES (${ownerA}, ${ROOT.machine}, ${ROOT.rootPath}, 'docs', ${GRANT_RESOURCE}, ${GRANT_ISSUER}, 'x', 'k')`;
    });

    await disconnect;

    expect((await rowsOf(ownerA)).bindings).toEqual([]);
    await expect(
      asOwner(sql, ownerA, (tx) => tx`select id from stored_credentials`),
    ).resolves.toHaveLength(0);
  });

  it('A disconnect that waits on a completion also removes the replacement it wrote', async () => {
    const ownerA = await owner('bind-replacement');
    await confirm(ownerA, 'a');
    await bindings.confirm(
      ownerA,
      { ...ROOT, serverName: 'wiki', key: KEY, digest: digest('c') },
      () => [],
    );
    await logins.start(startInput(ownerA, 'o.replacing', 'key-2'));

    const [old] = (await bindingsAt(ownerA)).filter(
      (row) => row.serverName === 'docs',
    );

    let disconnect: Promise<boolean> = Promise.resolve(false);

    // The final write of a completion: it holds the login row while the
    // disconnect reads the old binding and then waits on that row.
    await asOwner(sql, ownerA, async (tx) => {
      await tx`delete from mcp_oauth_logins where owner_user_id = ${ownerA}`;

      disconnect = bindings.disconnect(ownerA, old?.id ?? '');
      await new Promise((resolve) => setTimeout(resolve, 300));

      await tx`delete from mcp_grant_bindings where id = ${old?.id ?? ''}`;
      await tx`INSERT INTO mcp_grant_bindings
          (owner_user_id, machine, root_path, server_name, resource, issuer, definition_digest, digest_key_id)
        VALUES (${ownerA}, ${ROOT.machine}, ${ROOT.rootPath}, 'docs', ${GRANT_RESOURCE}, ${GRANT_ISSUER}, ${'b'.repeat(64)}, 'key-2')`;
    });

    await expect(disconnect).resolves.toBe(true);
    expect((await bindingsAt(ownerA)).map((row) => row.serverName)).toEqual([
      'wiki',
    ]);
  });

  /** Replaces every binding of the entry but its own key's, as `supersededBindings` does. */
  const otherKeys =
    (keyId: string) =>
    (rows: ReadonlyArray<{ id: string; digestKeyId: string }>) =>
      rows.flatMap((row) => (row.digestKeyId === keyId ? [] : [row.id]));

  const confirmUnder = (ownerUserId: string, value: string, keyId: string) =>
    bindings.confirm(
      ownerUserId,
      { ...ROOT, serverName: 'docs', key: KEY, digest: digest(value, keyId) },
      otherKeys(keyId),
    );

  /** Holds the grant lock of `ownerUserId` until `count` writers wait on it. */
  async function whileGrantLocked<T>(
    ownerUserId: string,
    count: number,
    start: () => Promise<T>,
  ): Promise<T> {
    // The holder returns the writers unawaited, so it commits while they wait.
    const { started } = await asOwner(sql, ownerUserId, async (tx) => {
      await tx`select id from stored_credentials for update`;

      const writers = start();

      await waitForGrantLockWaits(sql, count);

      return { started: writers };
    });

    return started;
  }

  it('Two confirmations across a key rotation leave one binding of the entry', async () => {
    const ownerA = await owner('bind-rotation-race');
    await confirm(ownerA, 'a');

    // Both confirmations start before either one can write.
    const both = whileGrantLocked(ownerA, 2, () =>
      Promise.all([
        confirmUnder(ownerA, 'b', 'key-2'),
        confirmUnder(ownerA, 'c', 'key-3'),
      ]),
    );

    await expect(both).resolves.toEqual([true, true]);
    expect((await rowsOf(ownerA)).bindings).toHaveLength(1);
  });

  it('A completion and a confirmation across a key rotation leave one binding of the entry', async () => {
    const ownerA = await owner('bind-completion-race');
    await confirm(ownerA, 'a');
    await logins.start(startInput(ownerA, 'o.racing', 'key-2'));
    const claimed = await logins.claim(ownerA, 'o.racing');

    const both = whileGrantLocked(ownerA, 2, () =>
      Promise.all([
        logins.finish(ownerA, {
          loginId: claimed?.id ?? '',
          grant: grantSecret(),
          expiresAt: null,
          fence: claimed?.fence ?? null,
          binding: {
            ...ROOT,
            serverName: 'docs',
            digest: digest('d', 'key-2'),
            supersede: otherKeys('key-2'),
          },
        }),
        confirmUnder(ownerA, 'c', 'key-3'),
      ]),
    );

    const grantId: unknown = expect.any(String);

    await expect(both).resolves.toEqual([{ grantId }, true]);
    expect((await rowsOf(ownerA)).bindings).toHaveLength(1);
  });
});
