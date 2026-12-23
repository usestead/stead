/**
 * The owner lane of `stored_credentials` against the real database, with the
 * non-superuser table owner that production uses (add-owner-mcp-oauth T8,
 * T13). Every owner row is created through the owner RLS lane only.
 */
import { randomBytes, randomUUID } from 'node:crypto';

import { drizzle } from 'drizzle-orm/postgres-js';
import postgres, { type Sql } from 'postgres';
import { z } from 'zod';

import { BUILT_IN_DEFAULTS } from '../../instance-config/stead-config-defaults';
import { parseCredentialKeys } from '../credential-keys';
import { CredentialOperations } from '../operations/credential-operations';
import { grantSecret } from '../../testing/mcp-grant-fixtures';
import {
  asOwner,
  insertOwnerGrant,
  insertUser,
} from '../../testing/owner-grant-rows';
import { openMcpGrant } from './credential-cipher';
import { OwnerGrantRepository } from './owner-grant.repository';
import { OwnerMcpGrants } from './owner-mcp-grants';
import { StoredCredentialRepository } from './stored-credential.repository';

const INSUFFICIENT_PRIVILEGE = '42501';

function freshRing(...extra: ReadonlyArray<string>) {
  return parseCredentialKeys([randomBytes(32).toString('base64'), ...extra]);
}

describe('owner Credential lane', () => {
  let sql: Sql;
  let repository: StoredCredentialRepository;
  let db: ReturnType<typeof drizzle>;
  let ownerA = '';
  let ownerB = '';
  let grantA = '';
  const ringValue = randomBytes(32).toString('base64');
  const ring = parseCredentialKeys([ringValue]);

  /** A transaction with only the given settings, and no identity unless named. */
  function withSettings<T>(
    settings: Readonly<Record<string, string>>,
    work: (tx: Sql) => Promise<T>,
  ) {
    return sql.begin(async (tx) => {
      for (const [name, value] of Object.entries(settings)) {
        await tx`select set_config(${name}, ${value}, true)`;
      }

      return work(tx);
    });
  }

  const grantIdsVisible = (tx: Sql) =>
    tx<
      Array<{ id: string }>
    >`select id from stored_credentials where owner_user_id is not null`;

  beforeAll(async () => {
    sql = postgres(z.string().min(1).parse(process.env.POSTGRES_URL), {
      max: 4,
    });
    db = drizzle({ client: sql });
    repository = new StoredCredentialRepository(db);
    ownerA = await insertUser(sql, 'owner-lane-a');
    ownerB = await insertUser(sql, 'owner-lane-b');
    grantA = await insertOwnerGrant(sql, {
      ownerUserId: ownerA,
      ring,
      secret: grantSecret(),
    });
  });

  afterAll(async () => {
    if (sql) {
      // Owner rows cascade from users.
      await sql`DELETE FROM users WHERE id IN (${ownerA}, ${ownerB})`;
      await sql.end();
    }
  });

  it('runs as a role without BYPASSRLS on a table with forced RLS', async () => {
    const [role] = await sql<
      Array<{ rolsuper: boolean; rolbypassrls: boolean }>
    >`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`;

    expect(role).toEqual({ rolsuper: false, rolbypassrls: false });

    const [table] = await sql<
      Array<{ relrowsecurity: boolean; relforcerowsecurity: boolean }>
    >`SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = 'stored_credentials'`;

    expect(table).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
  });

  describe('Owner Credentials are visible only to their owner', () => {
    it('the owner reads the grant', async () => {
      const rows = await asOwner(sql, ownerA, grantIdsVisible);

      expect(rows.map((row) => row.id)).toEqual([grantA]);
    });

    it('Another owner reads a grant', async () => {
      await expect(asOwner(sql, ownerB, grantIdsVisible)).resolves.toEqual([]);
    });

    it('Another owner changes or deletes a grant', async () => {
      const updated = await asOwner(
        sql,
        ownerB,
        (tx) =>
          tx`update stored_credentials set status = 'needs_login', owner_user_id = ${ownerB} where id = ${grantA}`,
      );

      const deleted = await asOwner(
        sql,
        ownerB,
        (tx) => tx`delete from stored_credentials where id = ${grantA}`,
      );

      expect(updated.count).toBe(0);
      expect(deleted.count).toBe(0);

      const [row] = await asOwner(
        sql,
        ownerA,
        (tx) =>
          tx<
            Array<{ status: string; owner_user_id: string }>
          >`select status, owner_user_id from stored_credentials where id = ${grantA}`,
      );

      expect(row).toEqual({ status: 'active', owner_user_id: ownerA });
    });

    it('Another owner inserts a grant for A', async () => {
      await expect(
        asOwner(
          sql,
          ownerB,
          (tx) =>
            tx`INSERT INTO stored_credentials
                 (owner_user_id, service, kind, key_id, payload_format, payload, resource, issuer, grant_generation)
               VALUES (${ownerA}, 'mcp', 'oauth', 'k', 1, '\\x00', 'https://forged.example/mcp', 'https://auth.example', 1)`,
        ),
      ).rejects.toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
    });

    it('the owner cannot move a grant to another owner', async () => {
      await expect(
        asOwner(
          sql,
          ownerA,
          (tx) =>
            tx`update stored_credentials set owner_user_id = ${ownerB} where id = ${grantA}`,
        ),
      ).rejects.toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
    });

    it('No identity sees no grant', async () => {
      await expect(withSettings({}, grantIdsVisible)).resolves.toEqual([]);
      await expect(
        withSettings({ 'app.current_user_id': '' }, grantIdsVisible),
      ).resolves.toEqual([]);
    });

    it('The system marker alone sees no owner row', async () => {
      const system = { 'app.credential_system': '1' };

      await expect(withSettings(system, grantIdsVisible)).resolves.toEqual([]);

      const updated = await withSettings(
        system,
        (tx) =>
          tx`update stored_credentials set status = 'needs_login' where id = ${grantA}`,
      );

      const deleted = await withSettings(
        system,
        (tx) => tx`delete from stored_credentials where id = ${grantA}`,
      );

      expect(updated.count).toBe(0);
      expect(deleted.count).toBe(0);
      await expect(asOwner(sql, ownerA, grantIdsVisible)).resolves.toEqual([
        { id: grantA },
      ]);
    });

    it('the re-key marker reads and updates owner rows but cannot insert or delete one', async () => {
      const rekey = {
        'app.credential_system': '1',
        'app.credential_rekey': '1',
      };

      const seen = await withSettings(rekey, grantIdsVisible);
      expect(seen.map((row) => row.id)).toContain(grantA);

      const deleted = await withSettings(
        rekey,
        (tx) => tx`delete from stored_credentials where id = ${grantA}`,
      );

      expect(deleted.count).toBe(0);

      await expect(
        withSettings(
          rekey,
          (tx) =>
            tx`INSERT INTO stored_credentials
                 (owner_user_id, service, kind, key_id, payload_format, payload, resource, issuer, grant_generation)
               VALUES (${ownerB}, 'mcp', 'oauth', 'k', 1, '\\x00', 'https://forged.example/mcp', 'https://auth.example', 1)`,
        ),
      ).rejects.toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
    });

    it('Two owners hold separate grants', async () => {
      const grantB = await insertOwnerGrant(sql, {
        ownerUserId: ownerB,
        ring,
        secret: grantSecret(),
      });

      try {
        const [onlyA, onlyB] = await Promise.all([
          asOwner(sql, ownerA, grantIdsVisible),
          asOwner(sql, ownerB, grantIdsVisible),
        ]);

        expect(onlyA).toEqual([{ id: grantA }]);
        expect(onlyB).toEqual([{ id: grantB }]);
      } finally {
        await asOwner(
          sql,
          ownerB,
          (tx) => tx`delete from stored_credentials where id = ${grantB}`,
        );
      }
    });
  });

  describe('the grant reads of a connection (T8)', () => {
    const KEY = {
      resource: 'https://mcp.example/mcp',
      issuer: 'https://auth.example',
    };

    it('An owner reads the own grant of a key on the owner lane', async () => {
      await expect(
        repository.findOwnerGrant(ownerA, KEY),
      ).resolves.toMatchObject({ id: grantA, ownerUserId: ownerA });
      await expect(
        repository.listResourceGrants(ownerA, KEY.resource),
      ).resolves.toMatchObject([{ id: grantA }]);
    });

    it('Another owner reads no grant of A, by key or by list', async () => {
      await expect(repository.findOwnerGrant(ownerB, KEY)).resolves.toBe(
        undefined,
      );
      await expect(
        repository.listResourceGrants(ownerB, KEY.resource),
      ).resolves.toEqual([]);
    });

    it('The installation reads no owner grant of the same key', async () => {
      await expect(repository.findInstallationGrant(KEY)).resolves.toBe(
        undefined,
      );
      await expect(
        repository.listInstallationGrants(),
      ).resolves.not.toContainEqual(expect.objectContaining({ id: grantA }));
      await expect(
        repository.listResourceGrants(null, KEY.resource),
      ).resolves.not.toContainEqual(expect.objectContaining({ id: grantA }));
    });

    it('A resource read returns every issuer of that resource and no other resource', async () => {
      const resource = 'https://listed.example/mcp';
      const otherResource = 'https://unlisted.example/mcp';

      const keys = [
        { resource, issuer: KEY.issuer },
        { resource, issuer: 'https://second-auth.example' },
        { resource: otherResource, issuer: KEY.issuer },
        { resource: otherResource, issuer: 'https://third-auth.example' },
      ];

      const ownerIds = await Promise.all(
        keys.map((key) =>
          insertOwnerGrant(sql, {
            ownerUserId: ownerB,
            ring,
            secret: grantSecret(key),
          }),
        ),
      );

      const installationIds = keys.map(() => randomUUID());

      await Promise.all(
        keys.map((key, index) =>
          repository.insertInstallationGrant({
            id: installationIds[index] ?? '',
            ...key,
            keyId: 'k',
            payloadFormat: 1,
            payload: Buffer.alloc(1),
            expiresAt: null,
          }),
        ),
      );

      try {
        const idsOf = async (holder: string | null) => {
          const rows = await repository.listResourceGrants(holder, resource);

          return rows.map((row) => row.id).toSorted();
        };

        await expect(idsOf(ownerB)).resolves.toEqual(
          ownerIds.slice(0, 2).toSorted(),
        );
        await expect(idsOf(null)).resolves.toEqual(
          installationIds.slice(0, 2).toSorted(),
        );
        // Owner A holds no grant of this resource.
        await expect(idsOf(ownerA)).resolves.toEqual([]);
      } finally {
        await asOwner(
          sql,
          ownerB,
          (tx) =>
            tx`delete from stored_credentials where id in ${tx(ownerIds)}`,
        );
        await Promise.all(
          installationIds.map((id) =>
            repository.deleteById({ id, expectedVersion: 1 }),
          ),
        );
      }
    });
  });

  describe('owner grant service (T8)', () => {
    const grants = () => new OwnerMcpGrants(new OwnerGrantRepository(db), ring);

    it('An owner sees only own grants', async () => {
      await expect(grants().list(ownerB)).resolves.toEqual([]);

      const listed = await grants().list(ownerA);

      expect(listed).toEqual([
        {
          id: grantA,
          resource: 'https://mcp.example/mcp',
          issuer: 'https://auth.example',
          state: 'active',
          expiresAt: null,
        },
      ]);
    });

    it('another owner cannot disconnect a grant of A', async () => {
      await expect(grants().remove(ownerB, grantA)).resolves.toEqual({
        deleted: false,
      });
      await expect(asOwner(sql, ownerA, grantIdsVisible)).resolves.toEqual([
        { id: grantA },
      ]);
    });

    it('the owner disconnects a grant and gets its token back for revocation', async () => {
      const id = await insertOwnerGrant(sql, {
        ownerUserId: ownerB,
        ring,
        secret: grantSecret({ resource: 'https://other.example/mcp' }),
      });

      const removed = await grants().remove(ownerB, id);

      expect(removed).toMatchObject({
        deleted: true,
        grant: { refreshToken: grantSecret().refreshToken },
      });
      await expect(asOwner(sql, ownerB, grantIdsVisible)).resolves.toEqual([]);
    });

    it('lists a grant whose key is not configured as key missing', async () => {
      const [summary] = await new OwnerMcpGrants(
        new OwnerGrantRepository(db),
        freshRing(),
      ).list(ownerA);

      expect(summary?.state).toBe('key missing');
    });
  });

  describe('The startup key check reads only key ids', () => {
    it('The aggregate exposes only key ids', async () => {
      const rows = await sql<
        Array<{ stead_stored_credential_key_ids: string }>
      >`select * from stead_stored_credential_key_ids()`;

      expect(rows.columns.map((column) => column.name)).toEqual([
        'stead_stored_credential_key_ids',
      ]);
      expect(rows.map((row) => Object.keys(row))).toContainEqual([
        'stead_stored_credential_key_ids',
      ]);
      expect(rows.map((row) => row.stead_stored_credential_key_ids)).toContain(
        ring.primary?.id,
      );
      await expect(repository.keyIdsInUse()).resolves.toContain(
        ring.primary?.id,
      );
    });

    it('both functions are pinned SECURITY DEFINER owned by a BYPASSRLS role, executable by app but not PUBLIC', async () => {
      const functions = await sql`
        SELECT p.proname AS name,
               p.prosecdef AS definer,
               p.proconfig AS config,
               r.rolname AS owner,
               r.rolbypassrls AS owner_bypasses_rls,
               has_function_privilege('public', p.oid, 'EXECUTE') AS public_execute,
               has_function_privilege('app', p.oid, 'EXECUTE') AS app_execute
        FROM pg_proc p JOIN pg_roles r ON r.oid = p.proowner
        WHERE p.proname IN ('stead_stored_credential_key_ids', 'stead_purge_stored_credentials')
        ORDER BY p.proname`;

      const expected = {
        definer: true,
        config: ['search_path=public'],
        owner: 'app_rls',
        owner_bypasses_rls: true,
        public_execute: false,
        app_execute: true,
      };

      expect(functions).toEqual([
        { name: 'stead_purge_stored_credentials', ...expected },
        { name: 'stead_stored_credential_key_ids', ...expected },
      ]);
    });

    it('app_rls holds no write privilege on any table except DELETE on stored_credentials', async () => {
      const writes = await sql`
        SELECT table_name, privilege_type
        FROM information_schema.role_table_grants
        WHERE grantee = 'app_rls'
          AND privilege_type IN ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')
        ORDER BY table_name, privilege_type`;

      expect(writes).toEqual([
        { table_name: 'stored_credentials', privilege_type: 'DELETE' },
      ]);
    });
  });

  describe('The rotate command can purge rows of a removed key', () => {
    const purge = (tx: Sql, keyId: string) =>
      tx`select * from stead_purge_stored_credentials(array[${keyId}]::text[])`;

    async function rowOfRemovedKey(): Promise<{ id: string; keyId: string }> {
      const removedRing = freshRing();

      const id = await insertOwnerGrant(sql, {
        ownerUserId: ownerB,
        ring: removedRing,
        secret: grantSecret({ resource: 'https://purged.example/mcp' }),
      });

      return { id, keyId: removedRing.primary?.id ?? '' };
    }

    it('An owner identity cannot purge', async () => {
      const row = await rowOfRemovedKey();

      await expect(
        withSettings(
          { 'app.current_user_id': ownerB, 'app.credential_purge': '1' },
          (tx) => purge(tx, row.keyId),
        ),
      ).rejects.toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
      await expect(
        asOwner(sql, ownerB, (tx) => purge(tx, row.keyId)),
      ).rejects.toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
      await expect(asOwner(sql, ownerB, grantIdsVisible)).resolves.toEqual([
        { id: row.id },
      ]);

      await asOwner(
        sql,
        ownerB,
        (tx) => tx`delete from stored_credentials where id = ${row.id}`,
      );
    });

    it('The system marker cannot purge', async () => {
      const row = await rowOfRemovedKey();

      const refused: ReadonlyArray<Record<string, string>> = [
        { 'app.credential_system': '1' },
        { 'app.credential_system': '1', 'app.credential_purge': '1' },
        {},
      ];

      for (const settings of refused) {
        await expect(
          withSettings(settings, (tx) => purge(tx, row.keyId)),
        ).rejects.toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
      }

      await expect(asOwner(sql, ownerB, grantIdsVisible)).resolves.toEqual([
        { id: row.id },
      ]);

      await asOwner(
        sql,
        ownerB,
        (tx) => tx`delete from stored_credentials where id = ${row.id}`,
      );
    });

    it('A dry run deletes nothing, and --confirm deletes only rows of the removed key', async () => {
      const row = await rowOfRemovedKey();

      const dryRun = await repository.purgeKeyIds({
        missingKeyIds: [row.keyId],
        confirm: false,
      });

      expect(dryRun).toEqual({ oauth: 1 });
      await expect(asOwner(sql, ownerB, grantIdsVisible)).resolves.toEqual([
        { id: row.id },
      ]);

      const confirmed = await repository.purgeKeyIds({
        missingKeyIds: [row.keyId],
        confirm: true,
      });

      expect(confirmed).toEqual({ oauth: 1 });
      expect(JSON.stringify(confirmed)).not.toContain(ownerB);
      await expect(asOwner(sql, ownerB, grantIdsVisible)).resolves.toEqual([]);
      await expect(asOwner(sql, ownerA, grantIdsVisible)).resolves.toEqual([
        { id: grantA },
      ]);
      await expect(repository.keyIdsInUse()).resolves.not.toContain(row.keyId);
    });

    it('the purge marker ends with the purge transaction', async () => {
      const [setting] = await sql<
        Array<{ value: string | null }>
      >`select current_setting('app.credential_purge', true) as value`;

      expect(setting?.value ?? '').toBe('');
    });
  });

  describe('Key rotation re-encrypts MCP rows', () => {
    it('Rotation moves an owner grant, and Status lists no owner row', async () => {
      const newRing = parseCredentialKeys([
        randomBytes(32).toString('base64'),
        ringValue,
      ]);

      const operations = new CredentialOperations(
        repository,
        newRing,
        new Map(),
        { config: { ...BUILT_IN_DEFAULTS } },
      );

      const result = await operations.rotateKeys();

      expect(JSON.stringify(result)).not.toContain(ownerA);
      expect(JSON.stringify(result)).not.toContain('mcp.example');

      const [row] = await asOwner(
        sql,
        ownerA,
        (tx) =>
          tx<
            Array<{
              id: string;
              key_id: string;
              owner_user_id: string;
              payload_format: number;
              payload: Buffer;
              resource: string;
              issuer: string;
            }>
          >`select * from stored_credentials where id = ${grantA}`,
      );

      expect(row?.key_id).toBe(newRing.primary?.id);

      const secret = openMcpGrant(
        newRing,
        {
          id: grantA,
          ownerUserId: ownerA,
          name: null,
          service: 'mcp',
          kind: 'oauth',
          resource: row?.resource ?? '',
          issuer: row?.issuer ?? '',
        },
        {
          keyId: row?.key_id ?? '',
          payloadFormat: row?.payload_format ?? 0,
          payload: row?.payload ?? Buffer.alloc(0),
        },
      );

      expect(secret.refreshToken).toBe(grantSecret().refreshToken);

      await expect(operations.status()).resolves.toEqual([]);

      const installationRows = [
        ...(await repository.listInstallation()),
        ...(await repository.listInstallationGrants()),
      ];

      expect(installationRows.map((r) => r.ownerUserId)).not.toContain(ownerA);
      expect(installationRows.map((r) => r.id)).not.toContain(grantA);
    });
  });
});
