/** Owner-uniqueness-removed schema state, proved on an isolated schema. */

import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';

import { knowledgeSpaces } from '../db/schema/knowledge-spaces';
import { TenantDbService } from '../db/tenant-db.service';

const TEST_DB_URL = process.env['TEST_DATABASE_URL'];

if (!TEST_DB_URL) {
  throw new Error(
    'TEST_DATABASE_URL is required for Knowledge Space compatibility tests',
  );
}

type SqlClient = ReturnType<typeof postgres>;

describe('Knowledge Space schema without owner uniqueness', () => {
  let adminSql: SqlClient;
  let compatSql: SqlClient;
  let tenantDb: TenantDbService;
  const schemaName = `knowledge_compat_${crypto.randomUUID().replaceAll('-', '')}`;

  beforeAll(async () => {
    const ssl = /sslmode=require/.test(TEST_DB_URL) ? 'require' : false;
    adminSql = postgres(TEST_DB_URL, { ssl, max: 1 });
    await adminSql`CREATE SCHEMA ${adminSql(schemaName)}`;

    compatSql = postgres(TEST_DB_URL, {
      ssl,
      max: 6,
      connection: { search_path: schemaName },
    });
    await compatSql`
      CREATE TABLE users (
        id text PRIMARY KEY
      )`;
    await compatSql`
      CREATE TABLE knowledge_spaces (
        knowledge_space_id uuid PRIMARY KEY,
        owner_user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name text NOT NULL DEFAULT 'Personal',
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )`;
    tenantDb = new TenantDbService(drizzle({ client: compatSql }));
  });

  afterAll(async () => {
    await compatSql?.end();

    if (adminSql) {
      await adminSql`DROP SCHEMA IF EXISTS ${adminSql(schemaName)} CASCADE`;
      await adminSql.end();
    }
  });

  async function addOwner(ownerUserId: string): Promise<void> {
    await compatSql`INSERT INTO users (id) VALUES (${ownerUserId})`;
  }

  it('rejects an owner-column conflict target because no owner unique index exists', async () => {
    const ownerUserId = crypto.randomUUID();
    await addOwner(ownerUserId);

    await expect(
      tenantDb.runAs(ownerUserId, (tx) =>
        tx
          .insert(knowledgeSpaces)
          .values({
            knowledgeSpaceId: crypto.randomUUID(),
            ownerUserId,
          })
          .onConflictDoNothing({ target: knowledgeSpaces.ownerUserId })
          .returning(),
      ),
    ).rejects.toMatchObject({ cause: { code: '42P10' } });

    await expect(
      tenantDb.runAs(ownerUserId, (tx) =>
        tx
          .select({ id: knowledgeSpaces.knowledgeSpaceId })
          .from(knowledgeSpaces)
          .where(eq(knowledgeSpaces.ownerUserId, ownerUserId)),
      ),
    ).resolves.toHaveLength(0);
  });
});
