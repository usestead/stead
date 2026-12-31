/**
 * Exercises the seen-marker migration's data step against an isolated `runs`
 * with forced RLS. The migration has no user identity, so the step must lift
 * FORCE to see any Run; otherwise it inserts nothing and every existing Chat
 * reads as unseen after the upgrade.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import postgres, { type Sql } from 'postgres';

const TEST_DB_URL = process.env['TEST_DATABASE_URL'];

if (!TEST_DB_URL) {
  throw new Error(
    'chat-seen-markers-migration.integration.test.ts requires TEST_DATABASE_URL; run it with `pnpm --filter api test:integration`.',
  );
}

const migrationsDirectory = path.join(__dirname, 'migrations');

const migrationDirectory = readdirSync(migrationsDirectory).find((name) =>
  name.endsWith('_chat_seen_markers'),
);

if (!migrationDirectory) {
  throw new Error('chat_seen_markers migration directory not found');
}

// Only the data step: the other statements need the full schema.
const dataStatements = readFileSync(
  path.join(migrationsDirectory, migrationDirectory, 'migration.sql'),
  'utf8',
)
  .split('--> statement-breakpoint')
  .map((statement) => statement.trim())
  .filter((statement) => /^(ALTER TABLE|INSERT).*"runs"/s.test(statement));

const schemaName = `chat_seen_markers_${randomUUID().replaceAll('-', '')}`;

describe('chat seen markers migration', () => {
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
      CREATE TABLE "${schemaName}"."runs" (
        id uuid PRIMARY KEY,
        user_id text NOT NULL,
        chat_id uuid NOT NULL,
        kind text NOT NULL,
        created_at timestamptz NOT NULL
      );
      ALTER TABLE "${schemaName}"."runs" ENABLE ROW LEVEL SECURITY;
      ALTER TABLE "${schemaName}"."runs" FORCE ROW LEVEL SECURITY;
      -- Fixture writes only: with no SELECT policy, the data step reads
      -- nothing unless the migration lifts FORCE around it.
      CREATE POLICY fixture_insert ON "${schemaName}"."runs"
        FOR INSERT WITH CHECK (true);
      CREATE TABLE "${schemaName}"."chat_seen_markers" (
        user_id text,
        chat_id uuid,
        seen_run_id uuid NOT NULL,
        PRIMARY KEY (user_id, chat_id)
      );
    `);
  });

  afterAll(async () => {
    if (sql) {
      await sql.unsafe(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
      await sql.end();
    }
  });

  it('starts each Chat at its latest turn Run and forces RLS again', async () => {
    const [older, compaction, other] = Array.from({ length: 3 }, () =>
      randomUUID(),
    );

    // Two Runs of one instant: the read breaks the tie by the higher id.
    const [tied, latest] = [randomUUID(), randomUUID()].sort();

    const chatId = randomUUID();
    const otherChatId = randomUUID();

    await sql`
      INSERT INTO runs (id, user_id, chat_id, kind, created_at) VALUES
        (${older}, 'a', ${chatId}, 'turn', '2026-12-01T00:00:00Z'),
        (${latest}, 'a', ${chatId}, 'turn', '2026-12-02T00:00:00Z'),
        (${tied}, 'a', ${chatId}, 'turn', '2026-12-02T00:00:00Z'),
        (${compaction}, 'a', ${chatId}, 'compaction', '2026-12-03T00:00:00Z'),
        (${other}, 'b', ${otherChatId}, 'turn', '2026-12-01T00:00:00Z')
    `;

    // Twice: a migration step stays idempotent.
    for (const statement of [...dataStatements, ...dataStatements]) {
      await sql.unsafe(statement);
    }

    expect(
      await sql`SELECT user_id, chat_id, seen_run_id FROM chat_seen_markers ORDER BY user_id`,
    ).toEqual([
      { user_id: 'a', chat_id: chatId, seen_run_id: latest },
      { user_id: 'b', chat_id: otherChatId, seen_run_id: other },
    ]);

    const [table] = await sql`
      SELECT relforcerowsecurity FROM pg_class
      WHERE oid = ${`${schemaName}.runs`}::regclass
    `;

    expect(table).toEqual({ relforcerowsecurity: true });
  });
});
