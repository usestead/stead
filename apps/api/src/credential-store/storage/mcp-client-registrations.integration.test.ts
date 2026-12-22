import { randomUUID } from 'node:crypto';

import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { z } from 'zod';

import { storedCredentials } from '../../db/schema';
import { pgErrorCode } from '../../db/pg-error';
import { TenantDbService } from '../../db/tenant-db.service';
import { BUILT_IN_DEFAULTS } from '../../instance-config/stead-config-defaults';

import { parseCredentialKeys } from '../credential-keys';
import {
  McpClientRegistrations,
  McpRegistrationBusyError,
} from './mcp-client-registrations';
import { CredentialOperations } from '../operations/credential-operations';
import { openMcpGrant, sealPayload } from './credential-cipher';
import { StoredCredentialRepository } from './stored-credential.repository';

type SqlClient = ReturnType<typeof postgres>;

const ring = parseCredentialKeys([Buffer.alloc(32, 7).toString('base64')]);
const ISSUER = 'https://auth.mcp-rows.test';
const CLIENT_SECRET = 'registered-client-secret-9f2c';

const client = {
  clientId: 'client-1',
  clientSecret: CLIENT_SECRET,
  redirectUri: 'https://stead.test/oauth/mcp/callback',
  tokenEndpointAuthMethod: 'client_secret_post',
} as const;

describe('MCP rows of stored_credentials', () => {
  let sql: SqlClient;
  let db: ReturnType<typeof drizzle>;
  let tenantDb: TenantDbService;
  let repository: StoredCredentialRepository;
  let registrations: McpClientRegistrations;
  let userId = '';
  const created: Array<string> = [];

  /** Raw system-context insert: the checks and indexes judge it, not the store. */
  async function insertRaw(columns: {
    readonly service: string;
    readonly kind: string;
    readonly name?: string | null;
    readonly resource?: string | null;
    readonly issuer?: string | null;
    readonly grantGeneration?: number | null;
    readonly ownerUserId?: string | null;
  }): Promise<string> {
    const id = randomUUID();
    created.push(id);

    await sql.begin(async (tx) => {
      await tx`select set_config('app.credential_system', '1', true)`;

      await tx`
        insert into stored_credentials
          (id, owner_user_id, name, service, kind, key_id, payload_format, payload,
           resource, issuer, grant_generation)
        values (${id}, ${columns.ownerUserId ?? null}, ${columns.name ?? null},
          ${columns.service}, ${columns.kind}, 'k', 1, ${Buffer.alloc(40)},
          ${columns.resource ?? null}, ${columns.issuer ?? null},
          ${columns.grantGeneration ?? null})
      `;
    });

    return id;
  }

  async function asSystem<T>(
    work: (tx: postgres.TransactionSql) => Promise<T>,
  ) {
    return sql.begin(async (tx) => {
      await tx`select set_config('app.credential_system', '1', true)`;

      return work(tx);
    });
  }

  const grant = (resource: string, issuer: string) =>
    insertRaw({
      service: 'mcp',
      kind: 'oauth',
      resource,
      issuer,
      grantGeneration: 1,
    });

  beforeAll(async () => {
    sql = postgres(z.string().min(1).parse(process.env.POSTGRES_URL), {
      max: 6,
    });
    db = drizzle({ client: sql });
    tenantDb = new TenantDbService(db);
    repository = new StoredCredentialRepository(db);
    registrations = new McpClientRegistrations(repository, ring);
    userId = randomUUID();
    await sql`INSERT INTO users (id, name, email) VALUES (${userId}, 'MCP Rows', ${`mcp-rows-${userId}@test.com`})`;
  });

  afterEach(async () => {
    const ids = created.splice(0);

    await sql.begin(async (tx) => {
      await tx`select set_config('app.credential_system', '1', true)`;
      await tx`delete from stored_credentials where id = any(${ids})`;
      await tx`delete from stored_credentials where service = 'mcp'`;
    });
  });

  afterAll(async () => {
    if (userId) await sql`DELETE FROM users WHERE id = ${userId}`;

    if (sql) await sql.end();
  });

  describe('keys', () => {
    it('A direct second insert fails', async () => {
      await grant('https://r.test/mcp', ISSUER);

      const error = await grant('https://r.test/mcp', ISSUER).catch(
        (error: unknown) => error,
      );

      expect(pgErrorCode(error)).toBe('23505');
      expect(String(error)).toContain(
        'stored_credentials_mcp_installation_grant_unique',
      );
    });

    it('An installation grant and a client row for one issuer coexist', async () => {
      await grant('https://r.test/mcp', ISSUER);
      await insertRaw({ service: 'mcp', kind: 'oauth_client', issuer: ISSUER });

      const [{ count }] = await asSystem(
        (tx) => tx<Array<{ count: string }>>`
        select count(*) from stored_credentials where issuer = ${ISSUER}`,
      );

      expect(count).toBe('2');
    });

    it('A second client row for one issuer fails', async () => {
      await insertRaw({ service: 'mcp', kind: 'oauth_client', issuer: ISSUER });

      const error = await insertRaw({
        service: 'mcp',
        kind: 'oauth_client',
        issuer: ISSUER,
      }).catch((error: unknown) => error);

      expect(pgErrorCode(error)).toBe('23505');
    });

    it('A static row with the same text in name collides with nothing', async () => {
      await insertRaw({ service: 'static', kind: 'api_key', name: ISSUER });
      await insertRaw({ service: 'mcp', kind: 'oauth_client', issuer: ISSUER });
      await grant('https://r.test/mcp', ISSUER);

      const [{ count }] = await asSystem(
        (tx) => tx<Array<{ count: string }>>`
        select count(*) from stored_credentials
        where name = ${ISSUER} or issuer = ${ISSUER}`,
      );

      expect(count).toBe('3');
    });

    it('names the service in each partial unique index, including the owner key', async () => {
      const rows = await sql<Array<{ indexname: string; indexdef: string }>>`
        select indexname, indexdef from pg_indexes
        where tablename = 'stored_credentials' and indexname like 'stored_credentials_mcp_%'
        order by indexname`;

      expect(rows.map((row) => row.indexname)).toStrictEqual([
        'stored_credentials_mcp_client_unique',
        'stored_credentials_mcp_installation_grant_unique',
        'stored_credentials_mcp_owner_grant_unique',
      ]);

      for (const row of rows) expect(row.indexdef).toContain("service = 'mcp'");

      expect(rows[2]?.indexdef).toContain('owner_user_id, resource, issuer');
    });
  });

  describe('checks', () => {
    it.each([
      [
        'an MCP row with a name',
        { service: 'mcp', kind: 'oauth_client', issuer: ISSUER, name: 'n' },
      ],
      ['an MCP row with no issuer', { service: 'mcp', kind: 'oauth_client' }],
      ['an MCP api key', { service: 'mcp', kind: 'api_key', issuer: ISSUER }],
      [
        'an MCP grant with no resource',
        { service: 'mcp', kind: 'oauth', issuer: ISSUER, grantGeneration: 1 },
      ],
      [
        'an MCP grant with no generation',
        {
          service: 'mcp',
          kind: 'oauth',
          issuer: ISSUER,
          resource: 'https://r',
        },
      ],
      [
        'a client row with a resource',
        {
          service: 'mcp',
          kind: 'oauth_client',
          issuer: ISSUER,
          resource: 'https://r',
        },
      ],
      [
        'a client row of another service',
        { service: 'static', kind: 'oauth_client', name: 'n' },
      ],
      [
        'a Codex row with an issuer',
        { service: 'openai-codex', kind: 'oauth', name: 'c', issuer: ISSUER },
      ],
      [
        'a static row with a grant generation',
        { service: 'static', kind: 'api_key', name: 's', grantGeneration: 1 },
      ],
    ])('refuses %s', async (_label, columns) => {
      const error = await insertRaw(columns).catch((error: unknown) => error);

      expect(pgErrorCode(error)).toBe('23514');
    });

    it('refuses a client row with an owner', async () => {
      const error = await insertRaw({
        service: 'mcp',
        kind: 'oauth_client',
        issuer: ISSUER,
        ownerUserId: userId,
      }).catch((error: unknown) => error);

      expect(pgErrorCode(error)).toBeDefined();
    });

    it('leaves a Codex row with every MCP column null', async () => {
      const id = await insertRaw({
        service: 'openai-codex',
        kind: 'oauth',
        name: 'codex-untouched',
      });

      const [row] = await asSystem(
        (tx) => tx<
          Array<{
            resource: string | null;
            issuer: string | null;
            grant_generation: number | null;
          }>
        >`
        select resource, issuer, grant_generation from stored_credentials where id = ${id}`,
      );

      expect(row).toStrictEqual({
        resource: null,
        issuer: null,
        grant_generation: null,
      });
    });
  });

  describe('visibility', () => {
    it('An owner cannot read the registration', async () => {
      await registrations.withLock(
        { issuer: ISSUER, lockTimeoutMs: 1000 },
        (locked) => locked.replace(client),
      );

      const asOwner = await tenantDb.runAs(userId, (tx) =>
        tx.select().from(storedCredentials),
      );

      expect(asOwner).toStrictEqual([]);
      expect(await db.select().from(storedCredentials)).toStrictEqual([]);
    });

    it('Status lists no registration', async () => {
      await registrations.withLock(
        { issuer: ISSUER, lockTimeoutMs: 1000 },
        (locked) => locked.replace(client),
      );

      await grant('https://r.test/mcp', ISSUER);

      const listed = await repository.listInstallation();
      expect(listed.some((row) => row.service === 'mcp')).toBe(false);

      const operations = new CredentialOperations(
        repository,
        ring,
        new Map([['key', 'api-key']]),
        { config: { ...BUILT_IN_DEFAULTS } },
      );

      const lines = await operations.status();

      expect(JSON.stringify(lines)).not.toContain(ISSUER);
      expect(lines.map((line) => line.name)).toStrictEqual(['key']);
    });
  });

  describe('rotation', () => {
    it('moves an installation grant and a client registration to the primary key', async () => {
      const oldRing = parseCredentialKeys([
        Buffer.alloc(32, 3).toString('base64'),
      ]);

      const activeRing = parseCredentialKeys([
        Buffer.alloc(32, 4).toString('base64'),
        Buffer.alloc(32, 3).toString('base64'),
      ]);

      await new McpClientRegistrations(repository, oldRing).withLock(
        { issuer: ISSUER, lockTimeoutMs: 1000 },
        (locked) => locked.replace(client),
      );

      const id = randomUUID();
      created.push(id);

      const binding = {
        id,
        ownerUserId: null,
        name: null,
        service: 'mcp',
        kind: 'oauth',
        resource: 'https://r.test/mcp',
        issuer: ISSUER,
      } as const;

      const grant = {
        accessToken: 'access',
        tokenType: 'Bearer',
        resource: 'https://r.test/mcp/',
        issuer: ISSUER,
        tokenEndpoint: `${ISSUER}/token`,
        clientId: 'client-1',
        tokenEndpointAuthMethod: 'none',
      } as const;

      const sealed = sealPayload(oldRing, binding, grant);

      await asSystem(
        (tx) => tx`
          insert into stored_credentials
            (id, service, kind, key_id, payload_format, payload, resource, issuer, grant_generation)
          values (${id}, 'mcp', 'oauth', ${sealed.keyId}, ${sealed.payloadFormat},
            ${sealed.payload}, ${binding.resource}, ${binding.issuer}, 1)`,
      );

      const operations = new CredentialOperations(
        repository,
        activeRing,
        new Map(),
        { config: { ...BUILT_IN_DEFAULTS } },
      );

      expect(await operations.rotateKeys()).toStrictEqual({
        rotated: 2,
        skipped: [],
        skippedOwnerRows: {},
        remaining: 0,
      });

      const rows = (await repository.listRowsForRotation()).filter(
        (row) => row.service === 'mcp',
      );

      expect(rows).toHaveLength(2);

      for (const row of rows) expect(row.keyId).toBe(activeRing.primary?.id);

      const moved = rows.find((row) => row.kind === 'oauth');
      expect(moved && openMcpGrant(activeRing, moved, moved)).toStrictEqual(
        grant,
      );

      const reopened = await new McpClientRegistrations(
        repository,
        activeRing,
      ).find(ISSUER);

      expect(reopened).toMatchObject(client);
    });
  });

  describe('registrations', () => {
    it('stores the client sealed under the exact issuer, which another spelling does not find', async () => {
      const stored = await registrations.withLock(
        { issuer: `${ISSUER}/`, lockTimeoutMs: 1000 },
        (locked) => locked.replace(client),
      );

      const found = await registrations.find(`${ISSUER}/`);

      expect(found).toMatchObject({ ...client, id: stored.id });
      await expect(registrations.find(ISSUER)).resolves.toBeUndefined();

      const [row] = await asSystem(
        (tx) => tx<Array<{ payload: Buffer; issuer: string }>>`
        select payload, issuer from stored_credentials where id = ${stored.id}`,
      );

      expect(row?.issuer).toBe(`${ISSUER}/`);
      expect(row?.payload.toString('utf8')).not.toContain(CLIENT_SECRET);
      expect(row?.payload.toString('latin1')).not.toContain(CLIENT_SECRET);
    });

    it('serializes two callers: the second sees the first row and writes none', async () => {
      const registered: Array<string> = [];

      const register = async (label: string) =>
        registrations.withLock(
          { issuer: ISSUER, lockTimeoutMs: 5000 },
          async (locked) => {
            if (locked.current !== undefined) return locked.current;

            registered.push(label);
            await new Promise((resolve) => setTimeout(resolve, 150));

            return locked.replace({ ...client, clientId: `by-${label}` });
          },
        );

      const [first, second] = await Promise.all([register('a'), register('b')]);

      expect(registered).toHaveLength(1);
      expect(second.clientId).toBe(first.clientId);

      const [{ count }] = await asSystem(
        (tx) => tx<Array<{ count: string }>>`
        select count(*) from stored_credentials where service = 'mcp'`,
      );

      expect(count).toBe('1');
    });

    it('fails a waiter with a busy error when the lock wait ends', async () => {
      let release: () => void = () => undefined;
      const held = new Promise<void>((resolve) => (release = resolve));
      let entered: () => void = () => undefined;
      const inside = new Promise<void>((resolve) => (entered = resolve));

      const holder = registrations.withLock(
        { issuer: ISSUER, lockTimeoutMs: 5000 },
        async () => {
          entered();
          await held;
        },
      );

      await inside;

      const waiter = registrations.withLock(
        { issuer: ISSUER, lockTimeoutMs: 200 },
        () => Promise.resolve('unreachable'),
      );

      try {
        await expect(waiter).rejects.toBeInstanceOf(McpRegistrationBusyError);
      } finally {
        release();
        await holder;
      }
    });

    it('does not let another issuer wait', async () => {
      let release: () => void = () => undefined;
      const held = new Promise<void>((resolve) => (release = resolve));
      let entered: () => void = () => undefined;
      const inside = new Promise<void>((resolve) => (entered = resolve));

      const holder = registrations.withLock(
        { issuer: ISSUER, lockTimeoutMs: 5000 },
        async () => {
          entered();
          await held;
        },
      );

      await inside;

      try {
        await expect(
          registrations.withLock(
            { issuer: 'https://other.mcp-rows.test', lockTimeoutMs: 200 },
            () => Promise.resolve('done'),
          ),
        ).resolves.toBe('done');
      } finally {
        release();
        await holder;
      }
    });

    it('replaces the registration of an issuer in place', async () => {
      const first = await registrations.withLock(
        { issuer: ISSUER, lockTimeoutMs: 1000 },
        (locked) => locked.replace(client),
      );

      const second = await registrations.withLock(
        { issuer: ISSUER, lockTimeoutMs: 1000 },
        (locked) => locked.replace({ ...client, clientId: 'client-2' }),
      );

      expect(second.id).not.toBe(first.id);
      expect((await registrations.find(ISSUER))?.clientId).toBe('client-2');
    });

    it('deletes only the registration it names', async () => {
      const first = await registrations.withLock(
        { issuer: ISSUER, lockTimeoutMs: 1000 },
        (locked) => locked.replace(client),
      );

      await registrations.withLock(
        { issuer: ISSUER, lockTimeoutMs: 1000 },
        (locked) => locked.replace({ ...client, clientId: 'client-2' }),
      );

      expect(await registrations.delete(first)).toBe(false);
      expect((await registrations.find(ISSUER))?.clientId).toBe('client-2');
    });

    it('treats a row it cannot open as absent', async () => {
      await insertRaw({ service: 'mcp', kind: 'oauth_client', issuer: ISSUER });

      expect(await registrations.find(ISSUER)).toBeUndefined();
    });

    it('The table stays forced with its one policy', async () => {
      const [table] = await sql`
        select relrowsecurity, relforcerowsecurity from pg_class where relname = 'stored_credentials'`;

      expect(table).toMatchObject({
        relrowsecurity: true,
        relforcerowsecurity: true,
      });
    });
  });
});
