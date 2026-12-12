/**
 * Exercises the monitor registry migration's data step against an isolated
 * `chat_deliveries` with forced RLS. A pending `monitor` delivery assigned to a
 * wake Run is what marks that Run as monitor-only, so the step must keep the
 * row and its Run pointer while it ends the delivery.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import postgres, { type Sql } from 'postgres';

const TEST_DB_URL = process.env['TEST_DATABASE_URL'];

if (!TEST_DB_URL) {
  throw new Error(
    'monitor-registry-migration.integration.test.ts requires TEST_DATABASE_URL; run it with `pnpm --filter api test:integration`.',
  );
}

const migrationsDirectory = path.join(__dirname, 'migrations');

const migrationDirectory = readdirSync(migrationsDirectory, {
  withFileTypes: true,
}).find(
  (entry) => entry.isDirectory() && entry.name.endsWith('_monitor_registry'),
);

if (!migrationDirectory) {
  throw new Error('monitor_registry migration directory not found');
}

// Only the data step: the other statements need the full schema.
const deliveryStatements = readFileSync(
  path.join(migrationsDirectory, migrationDirectory.name, 'migration.sql'),
  'utf8',
)
  .split('--> statement-breakpoint')
  .map((statement) => statement.trim())
  .filter((statement) => statement.includes('"chat_deliveries"'));

const schemaName = `monitor_registry_${randomUUID().replaceAll('-', '')}`;

type DeliveryRow = {
  id: string;
  state: string;
  run_id: string | null;
  delivered_message_id: string | null;
};

describe('monitor registry migration', () => {
  let sql: Sql;

  beforeAll(async () => {
    const ssl = /sslmode=require/.test(TEST_DB_URL) ? 'require' : false;
    sql = postgres(TEST_DB_URL, {
      ssl,
      max: 1,
      connection: { options: `-c search_path=${schemaName},public` },
    });

    await sql.unsafe(`CREATE SCHEMA "${schemaName}"`);
    await sql.unsafe(`
      CREATE TABLE "${schemaName}"."chat_deliveries" (
        id uuid PRIMARY KEY,
        producer text NOT NULL,
        state text NOT NULL,
        delivered_message_id uuid,
        run_id uuid,
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      ALTER TABLE "${schemaName}"."chat_deliveries" ENABLE ROW LEVEL SECURITY;
      ALTER TABLE "${schemaName}"."chat_deliveries" FORCE ROW LEVEL SECURITY;
      -- Fixture access only: with no UPDATE policy, the data step changes
      -- nothing unless the migration lifts FORCE around it.
      CREATE POLICY fixture_insert ON "${schemaName}"."chat_deliveries"
        FOR INSERT WITH CHECK (true);
      CREATE POLICY fixture_select ON "${schemaName}"."chat_deliveries"
        FOR SELECT USING (true);
    `);
  });

  afterAll(async () => {
    if (sql) {
      await sql.unsafe(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
      await sql.end();
    }
  });

  it('withdraws pending monitor deliveries and keeps the wake Run pointer', async () => {
    const assigned = {
      id: randomUUID(),
      runId: randomUUID(),
      messageId: randomUUID(),
    };

    const unassigned = randomUUID();
    const delivered = randomUUID();
    const job = randomUUID();

    await sql`
      INSERT INTO chat_deliveries (id, producer, state, run_id, delivered_message_id)
      VALUES
        (${assigned.id}, 'monitor', 'pending', ${assigned.runId}, ${assigned.messageId}),
        (${unassigned}, 'monitor', 'pending', NULL, NULL),
        (${delivered}, 'monitor', 'delivered', NULL, NULL),
        (${job}, 'job', 'pending', NULL, NULL)
    `;

    await sql.begin(async (tx) => {
      for (const statement of deliveryStatements) await tx.unsafe(statement);
    });

    const rows = await sql<Array<DeliveryRow>>`
      SELECT id, state, run_id, delivered_message_id FROM chat_deliveries
    `;

    expect(new Map(rows.map((row) => [row.id, row]))).toEqual(
      new Map([
        [
          assigned.id,
          {
            id: assigned.id,
            state: 'withdrawn',
            run_id: assigned.runId,
            delivered_message_id: assigned.messageId,
          },
        ],
        [
          unassigned,
          {
            id: unassigned,
            state: 'withdrawn',
            run_id: null,
            delivered_message_id: null,
          },
        ],
        [
          delivered,
          {
            id: delivered,
            state: 'delivered',
            run_id: null,
            delivered_message_id: null,
          },
        ],
        [
          job,
          {
            id: job,
            state: 'pending',
            run_id: null,
            delivered_message_id: null,
          },
        ],
      ]),
    );

    const [forced] = await sql<Array<{ relforcerowsecurity: boolean }>>`
      SELECT c.relforcerowsecurity
      FROM pg_class AS c
      JOIN pg_namespace AS n ON n.oid = c.relnamespace
      WHERE n.nspname = ${schemaName} AND c.relname = 'chat_deliveries'
    `;

    expect(forced?.relforcerowsecurity).toBe(true);
  });
});
