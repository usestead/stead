/**
 * Owner-declared servers and their header values against the real database,
 * with the non-superuser table owner that production uses
 * (add-owner-mcp-oauth D4, D9, D10, T8, T19). Statements under another
 * identity carry no owner predicate, so only row-level security keeps a row
 * out.
 */
import { randomBytes, randomUUID } from 'node:crypto';

import { drizzle } from 'drizzle-orm/postgres-js';
import postgres, { type Sql } from 'postgres';
import { z } from 'zod';

import { BUILT_IN_DEFAULTS } from '../../instance-config/stead-config-defaults';
import { asOwner, insertUser } from '../../testing/owner-grant-rows';
import { parseCredentialKeys } from '../credential-keys';
import { CredentialOperations } from '../operations/credential-operations';
import { openMcpHeader } from './credential-cipher';
import { purgeKeyIds } from './credential-lane';
import { OwnerMcpServers, type OwnerServerInput } from './owner-mcp-servers';
import { StoredCredentialRepository } from './stored-credential.repository';

const RLS_VIOLATION = '42501';
const VALUE = 'secret-header-value-4b1f';

type HeaderRow = {
  id: string;
  owner_user_id: string;
  key_id: string;
  payload_format: number;
  payload: Buffer;
  resource: string;
};

async function sqlStateOf(work: Promise<unknown>): Promise<string | undefined> {
  try {
    await work;

    return undefined;
  } catch (error) {
    return z.object({ code: z.string() }).parse(error).code;
  }
}

const header = (url = 'https://a.example/mcp', value?: string) =>
  ({
    name: 'docs',
    url,
    mode: 'header',
    header: { name: 'X-Api-Key', ...(value !== undefined && { value }) },
  }) satisfies OwnerServerInput;

describe('owner-declared servers against the database', () => {
  let sql: Sql;
  let db: ReturnType<typeof drizzle>;
  const ringValue = randomBytes(32).toString('base64');
  const ring = parseCredentialKeys([ringValue]);
  let servers: OwnerMcpServers;
  const owners: Array<string> = [];

  async function owner(tag: string): Promise<string> {
    const id = await insertUser(sql, tag);
    owners.push(id);

    return id;
  }

  const headerRows = (ownerUserId: string) =>
    asOwner(
      sql,
      ownerUserId,
      (tx) =>
        tx<
          Array<HeaderRow>
        >`select * from stored_credentials where kind = 'header'`,
    );

  const declarations = (ownerUserId: string) =>
    asOwner(
      sql,
      ownerUserId,
      (tx) =>
        tx<
          Array<{ id: string; header_credential_id: string | null }>
        >`select id, header_credential_id from mcp_owner_servers`,
    );

  const generation = async (ownerUserId: string) => {
    const [row] = await asOwner(
      sql,
      ownerUserId,
      (tx) =>
        tx<
          Array<{ generation: number }>
        >`select generation from mcp_owner_server_lists`,
    );

    return row?.generation;
  };

  async function declared(
    ownerUserId: string,
    input: OwnerServerInput,
    store = servers,
  ) {
    const saved = await store.create(ownerUserId, input);

    if (!('row' in saved)) throw new Error(saved.failure);

    return saved.row;
  }

  beforeAll(() => {
    sql = postgres(z.string().min(1).parse(process.env.POSTGRES_URL), {
      max: 2,
    });
    db = drizzle({ client: sql });
    servers = new OwnerMcpServers(db, ring);
  });

  afterAll(async () => {
    if (sql) {
      if (owners.length > 0) {
        await sql`DELETE FROM users WHERE id IN ${sql(owners)}`;
      }

      await sql.end();
    }
  });

  it('both tables have enabled and forced row-level security', async () => {
    const tables = await sql<
      Array<{ relrowsecurity: boolean; relforcerowsecurity: boolean }>
    >`SELECT relrowsecurity, relforcerowsecurity FROM pg_class
       WHERE relname IN ('mcp_owner_servers', 'mcp_owner_server_lists')`;

    expect(tables).toEqual([
      { relrowsecurity: true, relforcerowsecurity: true },
      { relrowsecurity: true, relforcerowsecurity: true },
    ]);
  });

  it('A valid declaration is saved, and each change raises the generation', async () => {
    const ownerA = await owner('decl-saved');

    const row = await declared(ownerA, {
      name: 'docs',
      url: 'https://mcp.example/mcp',
      mode: 'oauth',
    });

    expect(row).toMatchObject({ name: 'docs', authMode: 'oauth' });
    await expect(generation(ownerA)).resolves.toBe(1);

    await servers.update(ownerA, row.id, {
      name: 'docs',
      url: 'https://mcp.example/v2',
      mode: 'oauth',
    });
    await expect(generation(ownerA)).resolves.toBe(2);

    await servers.delete(ownerA, row.id);
    await expect(generation(ownerA)).resolves.toBe(3);
  });

  it('Two declarations differ only by case', async () => {
    const ownerA = await owner('decl-case');
    await declared(ownerA, {
      name: 'docs',
      url: 'https://a.example/mcp',
      mode: 'none',
    });

    await expect(
      servers.create(ownerA, {
        name: 'DOCS',
        url: 'https://b.example/mcp',
        mode: 'none',
      }),
    ).resolves.toEqual({ failure: 'name_taken' });
    await expect(declarations(ownerA)).resolves.toHaveLength(1);
  });

  it('A header value is sealed to the origin of its URL', async () => {
    const ownerA = await owner('decl-sealed');
    const row = await declared(ownerA, header(undefined, VALUE));
    const [stored] = await headerRows(ownerA);

    expect(row.headerCredentialId).toBe(stored?.id);
    expect(stored?.resource).toBe('https://a.example');
    expect(stored?.payload.toString('utf8')).not.toContain(VALUE);
    expect(
      openMcpHeader(
        ring,
        {
          id: stored?.id ?? '',
          ownerUserId: ownerA,
          name: null,
          service: 'mcp',
          kind: 'header',
          resource: stored?.resource ?? null,
          issuer: null,
        },
        {
          keyId: stored?.key_id ?? '',
          payloadFormat: stored?.payload_format ?? 0,
          payload: stored?.payload ?? Buffer.alloc(0),
        },
      ),
    ).toEqual({ name: 'X-Api-Key', value: VALUE });
  });

  it('A new origin without a value is refused, and the value stays with the old origin', async () => {
    const ownerA = await owner('decl-origin');
    const row = await declared(ownerA, header(undefined, VALUE));
    const [before] = await headerRows(ownerA);

    await expect(
      servers.update(ownerA, row.id, header('https://b.example/mcp')),
    ).resolves.toEqual({ failure: 'header_value_required' });
    await expect(headerRows(ownerA)).resolves.toEqual([before]);
  });

  it('A new path on the same origin keeps the value', async () => {
    const ownerA = await owner('decl-path');
    const row = await declared(ownerA, header(undefined, VALUE));
    const [before] = await headerRows(ownerA);

    await expect(
      servers.update(ownerA, row.id, header('https://a.example/v2/mcp')),
    ).resolves.toMatchObject({
      row: { url: 'https://a.example/v2/mcp', headerCredentialId: before?.id },
    });
  });

  it('A new value replaces the header row, and a change of mode deletes it', async () => {
    const ownerA = await owner('decl-replace');
    const row = await declared(ownerA, header(undefined, VALUE));
    const [before] = await headerRows(ownerA);

    const replaced = await servers.update(
      ownerA,
      row.id,
      header('https://b.example/mcp', 'new-value'),
    );

    const [after] = await headerRows(ownerA);

    expect(after?.id).not.toBe(before?.id);
    expect(after?.resource).toBe('https://b.example');
    expect(replaced).toMatchObject({ row: { headerCredentialId: after?.id } });

    await servers.update(ownerA, row.id, {
      name: 'docs',
      url: 'https://b.example/mcp',
      mode: 'none',
    });
    await expect(headerRows(ownerA)).resolves.toEqual([]);
  });

  it('A deleted declaration leaves no header row', async () => {
    const ownerA = await owner('decl-delete');
    const row = await declared(ownerA, header(undefined, VALUE));

    await expect(servers.delete(ownerA, row.id)).resolves.toBe(true);
    await expect(headerRows(ownerA)).resolves.toEqual([]);
    await expect(declarations(ownerA)).resolves.toEqual([]);
  });

  describe('another owner (T8, T19)', () => {
    it('Another owner lists declarations', async () => {
      const ownerA = await owner('decl-list-a');
      const ownerB = await owner('decl-list-b');
      await declared(ownerA, header(undefined, VALUE));

      await expect(servers.list(ownerB)).resolves.toEqual([]);
      await expect(declarations(ownerB)).resolves.toEqual([]);
    });

    it('Another owner deletes a declaration', async () => {
      const ownerA = await owner('decl-del-a');
      const ownerB = await owner('decl-del-b');
      const row = await declared(ownerA, header(undefined, VALUE));

      await expect(servers.delete(ownerB, row.id)).resolves.toBe(false);
      await asOwner(
        sql,
        ownerB,
        (tx) => tx`delete from mcp_owner_servers where id = ${row.id}`,
      );
      await expect(declarations(ownerA)).resolves.toHaveLength(1);
      await expect(headerRows(ownerA)).resolves.toHaveLength(1);
    });

    it('Another owner inserts a declaration for A', async () => {
      const ownerA = await owner('decl-ins-a');
      const ownerB = await owner('decl-ins-b');

      expect(
        await sqlStateOf(
          asOwner(
            sql,
            ownerB,
            (
              tx,
            ) => tx`insert into mcp_owner_servers (owner_user_id, name, url, auth_mode)
              values (${ownerA}, 'docs', 'https://a.example/mcp', 'none')`,
          ),
        ),
      ).toBe(RLS_VIOLATION);
      expect(
        await sqlStateOf(
          asOwner(
            sql,
            ownerB,
            (
              tx,
            ) => tx`insert into mcp_owner_server_lists (owner_user_id, generation)
              values (${ownerA}, 7)`,
          ),
        ),
      ).toBe(RLS_VIOLATION);
      await expect(declarations(ownerA)).resolves.toEqual([]);
    });

    it('Another owner inserts a header row for A', async () => {
      const ownerA = await owner('decl-hdr-a');
      const ownerB = await owner('decl-hdr-b');

      expect(
        await sqlStateOf(
          asOwner(
            sql,
            ownerB,
            (tx) => tx`insert into stored_credentials
              (id, owner_user_id, service, kind, key_id, payload_format, payload, resource)
              values (${randomUUID()}, ${ownerA}, 'mcp', 'header', 'k1', 1, '\\x00'::bytea, 'https://a.example')`,
          ),
        ),
      ).toBe(RLS_VIOLATION);
      await expect(headerRows(ownerA)).resolves.toEqual([]);
    });

    it('Another owner reads a header value', async () => {
      const ownerA = await owner('decl-read-a');
      const ownerB = await owner('decl-read-b');
      await declared(ownerA, header(undefined, VALUE));

      await expect(headerRows(ownerB)).resolves.toEqual([]);
    });

    it('Another owner cannot overwrite the value', async () => {
      const ownerA = await owner('decl-over-a');
      const ownerB = await owner('decl-over-b');
      const row = await declared(ownerA, header(undefined, VALUE));
      const before = await headerRows(ownerA);

      await expect(
        servers.update(ownerB, row.id, header(undefined, 'stolen')),
      ).resolves.toEqual({ failure: 'not_found' });
      await asOwner(
        sql,
        ownerB,
        (tx) =>
          tx`update stored_credentials set payload = '\\x00'::bytea where kind = 'header'`,
      );
      await expect(headerRows(ownerA)).resolves.toEqual(before);
      await expect(headerRows(ownerB)).resolves.toEqual([]);
    });

    it('No identity sees no declaration', async () => {
      const ownerA = await owner('decl-none');
      await declared(ownerA, header(undefined, VALUE));

      const rows = await sql.begin(async (tx) => ({
        servers: await tx`select id from mcp_owner_servers`,
        lists: await tx`select owner_user_id from mcp_owner_server_lists`,
        headers:
          await tx`select id from stored_credentials where kind = 'header'`,
      }));

      expect(rows).toEqual({ servers: [], lists: [], headers: [] });
    });
  });

  describe('the operator commands', () => {
    it('Rotation moves a header value', async () => {
      const ownerA = await owner('decl-rotate');
      await declared(ownerA, header(undefined, VALUE));

      const newRing = parseCredentialKeys([
        randomBytes(32).toString('base64'),
        ringValue,
      ]);

      const operations = new CredentialOperations(
        new StoredCredentialRepository(db),
        newRing,
        new Map(),
        { config: { ...BUILT_IN_DEFAULTS } },
      );

      const result = await operations.rotateKeys();
      const [stored] = await headerRows(ownerA);

      expect(stored?.key_id).toBe(newRing.primary?.id);
      expect(JSON.stringify(result)).not.toContain(ownerA);
      expect(
        openMcpHeader(
          newRing,
          {
            id: stored?.id ?? '',
            ownerUserId: ownerA,
            name: null,
            service: 'mcp',
            kind: 'header',
            resource: stored?.resource ?? null,
            issuer: null,
          },
          {
            keyId: stored?.key_id ?? '',
            payloadFormat: stored?.payload_format ?? 0,
            payload: stored?.payload ?? Buffer.alloc(0),
          },
        ),
      ).toEqual({ name: 'X-Api-Key', value: VALUE });
      await expect(operations.status()).resolves.toEqual([]);
    });

    it('The purge counts header rows, and removes a value while the declaration stays', async () => {
      const ownerA = await owner('decl-purge');
      const removed = parseCredentialKeys([randomBytes(32).toString('base64')]);

      const row = await declared(
        ownerA,
        header(undefined, VALUE),
        new OwnerMcpServers(db, removed),
      );

      const missingKeyIds = [removed.primary?.id ?? ''];

      const dryRun = await purgeKeyIds(db, { missingKeyIds, confirm: false });

      expect(dryRun).toEqual({ header: 1 });
      expect(JSON.stringify(dryRun)).not.toContain(ownerA);

      await expect(
        purgeKeyIds(db, { missingKeyIds, confirm: true }),
      ).resolves.toEqual({ header: 1 });
      await expect(declarations(ownerA)).resolves.toEqual([
        { id: row.id, header_credential_id: null },
      ]);
      await expect(servers.list(ownerA)).resolves.toMatchObject([
        { id: row.id, headerName: 'X-Api-Key', headerCredentialId: null },
      ]);
    });

    it('The owner enters the value again', async () => {
      const ownerA = await owner('decl-reenter');
      const removed = parseCredentialKeys([randomBytes(32).toString('base64')]);

      const row = await declared(
        ownerA,
        header(undefined, VALUE),
        new OwnerMcpServers(db, removed),
      );

      await purgeKeyIds(db, {
        missingKeyIds: [removed.primary?.id ?? ''],
        confirm: true,
      });

      await expect(servers.update(ownerA, row.id, header())).resolves.toEqual({
        failure: 'header_value_required',
      });

      const entered = await servers.update(
        ownerA,
        row.id,
        header(undefined, 'new-value'),
      );

      const [stored] = await headerRows(ownerA);

      expect(entered).toMatchObject({
        row: { headerCredentialId: stored?.id },
      });
      expect(stored?.key_id).toBe(ring.primary?.id);
    });
  });
});
