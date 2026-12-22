/**
 * Owner logins and grant bindings against the real database, with the
 * non-superuser table owner that production uses (add-owner-mcp-oauth T8).
 * Rows are created through the owner lane only, and every statement under
 * another identity has no owner predicate, so only row-level security can
 * keep a row out.
 */
import { randomUUID } from 'node:crypto';

import postgres, { type Sql } from 'postgres';
import { z } from 'zod';

import { asOwner, insertUser } from '../../testing/owner-grant-rows';

const RLS_VIOLATION = '42501';

function insertLogin(tx: Sql, ownerUserId: string, id = randomUUID()) {
  return tx`INSERT INTO mcp_oauth_logins
      (id, owner_user_id, state_hash, server_name, resource, resource_key, issuer, issuer_metadata,
       redirect_uri, client_source, client_id, token_endpoint_auth_method, verifier_key_id, verifier,
       definition_digest, digest_key_id, expires_at)
    VALUES (${id}, ${ownerUserId}, ${randomUUID()}, 'docs', 'https://mcp.example/mcp',
      'https://mcp.example/mcp', 'https://auth.example', '{}'::jsonb,
      'https://stead.example/oauth/mcp/callback', 'document', 'client', 'none', 'k1', '\\x00'::bytea,
      'digest', 'k1', now() + interval '10 minutes')`;
}

function insertBinding(tx: Sql, ownerUserId: string, id = randomUUID()) {
  return tx`INSERT INTO mcp_grant_bindings
      (id, owner_user_id, machine, root_path, server_name, resource, issuer, definition_digest, digest_key_id)
    VALUES (${id}, ${ownerUserId}, 'host', '/srv/work', 'docs', 'https://mcp.example/mcp',
      'https://auth.example', ${randomUUID()}, 'k1')`;
}

async function sqlStateOf(work: Promise<unknown>): Promise<string | undefined> {
  try {
    await work;

    return undefined;
  } catch (error) {
    return z.object({ code: z.string() }).parse(error).code;
  }
}

describe('owner login and grant binding isolation', () => {
  let sql: Sql;
  let ownerA = '';
  let ownerB = '';
  const loginA = randomUUID();
  const bindingA = randomUUID();

  const loginIds = (tx: Sql) =>
    tx<Array<{ id: string }>>`select id from mcp_oauth_logins`;

  const bindingIds = (tx: Sql) =>
    tx<Array<{ id: string }>>`select id from mcp_grant_bindings`;

  beforeAll(async () => {
    sql = postgres(z.string().min(1).parse(process.env.POSTGRES_URL), {
      max: 2,
    });
    ownerA = await insertUser(sql, 'login-isolation-a');
    ownerB = await insertUser(sql, 'login-isolation-b');
    await asOwner(sql, ownerA, (tx) => insertLogin(tx, ownerA, loginA));
    await asOwner(sql, ownerA, (tx) => insertBinding(tx, ownerA, bindingA));
  });

  afterAll(async () => {
    if (sql) {
      // Login and binding rows cascade from users.
      await sql`DELETE FROM users WHERE id IN (${ownerA}, ${ownerB})`;
      await sql.end();
    }
  });

  it('forces row-level security on both tables', async () => {
    const tables = await sql<
      Array<{
        relname: string;
        relrowsecurity: boolean;
        relforcerowsecurity: boolean;
      }>
    >`SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class
        WHERE relname IN ('mcp_oauth_logins', 'mcp_grant_bindings') ORDER BY relname`;

    expect(tables).toEqual([
      {
        relname: 'mcp_grant_bindings',
        relrowsecurity: true,
        relforcerowsecurity: true,
      },
      {
        relname: 'mcp_oauth_logins',
        relrowsecurity: true,
        relforcerowsecurity: true,
      },
    ]);
  });

  it('the owner reads the login and the binding', async () => {
    await expect(asOwner(sql, ownerA, loginIds)).resolves.toEqual([
      { id: loginA },
    ]);
    await expect(asOwner(sql, ownerA, bindingIds)).resolves.toEqual([
      { id: bindingA },
    ]);
  });

  describe('OAuth login rows belong to one owner', () => {
    it('Another owner reads a login', async () => {
      await expect(asOwner(sql, ownerB, loginIds)).resolves.toEqual([]);
    });

    it('Another owner consumes a login', async () => {
      const claimed = await asOwner(
        sql,
        ownerB,
        (tx) =>
          tx`update mcp_oauth_logins set claimed_at = now(), owner_user_id = ${ownerB} where id = ${loginA}`,
      );

      const deleted = await asOwner(
        sql,
        ownerB,
        (tx) => tx`delete from mcp_oauth_logins where id = ${loginA}`,
      );

      expect([claimed.count, deleted.count]).toEqual([0, 0]);
      await expect(asOwner(sql, ownerA, loginIds)).resolves.toEqual([
        { id: loginA },
      ]);
    });

    it('Another owner inserts a login for A', async () => {
      await expect(
        sqlStateOf(asOwner(sql, ownerB, (tx) => insertLogin(tx, ownerA))),
      ).resolves.toBe(RLS_VIOLATION);
    });

    it('No identity sees no login', async () => {
      await expect(sql.begin(loginIds)).resolves.toEqual([]);
    });
  });

  describe('Grant bindings are visible only to their owner', () => {
    it('Another owner reads a binding', async () => {
      await expect(asOwner(sql, ownerB, bindingIds)).resolves.toEqual([]);
    });

    it('Another owner changes or deletes a binding', async () => {
      const updated = await asOwner(
        sql,
        ownerB,
        (tx) =>
          tx`update mcp_grant_bindings set owner_user_id = ${ownerB} where id = ${bindingA}`,
      );

      const deleted = await asOwner(
        sql,
        ownerB,
        (tx) => tx`delete from mcp_grant_bindings where id = ${bindingA}`,
      );

      expect([updated.count, deleted.count]).toEqual([0, 0]);
    });

    it('Another owner inserts a binding for A', async () => {
      await expect(
        sqlStateOf(asOwner(sql, ownerB, (tx) => insertBinding(tx, ownerA))),
      ).resolves.toBe(RLS_VIOLATION);
    });

    it('Another owner cannot confirm', async () => {
      // B binds the same Machine and root for itself: the row is B's alone.
      const bindingB = randomUUID();

      await asOwner(sql, ownerB, (tx) => insertBinding(tx, ownerB, bindingB));

      await expect(asOwner(sql, ownerA, bindingIds)).resolves.toEqual([
        { id: bindingA },
      ]);
      await expect(asOwner(sql, ownerB, bindingIds)).resolves.toEqual([
        { id: bindingB },
      ]);
    });

    it('No identity sees no binding', async () => {
      await expect(sql.begin(bindingIds)).resolves.toEqual([]);
    });
  });

  it('gives app_rls no privilege on either table', async () => {
    const grants = await sql<Array<{ privilege_type: string }>>`
      SELECT privilege_type FROM information_schema.role_table_grants
        WHERE grantee = 'app_rls' AND table_name IN ('mcp_oauth_logins', 'mcp_grant_bindings')`;

    expect(grants).toEqual([]);
  });
});
