/**
 * RLS integration tests — quiet-hours tenancy. Requires a real PostgreSQL
 * connection (TEST_DATABASE_URL; the test:integration globalSetup provisions a
 * non-superuser table-owner role, the worst case for a self-hosted deployment).
 *
 * Acceptance criteria (quiet-hours spec):
 * - RLS ENABLED *and* FORCED on quiet_hours
 * - per-user isolation: A sees only A's window; B sees none of it
 * - the identity-absent context (runAsPublic, the public-share path) reads nothing
 * - a cross-tenant UPDATE and DELETE affect no row; forged inserts and
 *   user_id rewrites are rejected (42501)
 * - the check constraints reject off-grid, out-of-range, and equal bounds
 *   written directly
 */

import { type Sql } from 'postgres';

const TEST_DB_URL = process.env['TEST_DATABASE_URL'];
const describeIfDb = TEST_DB_URL ? describe : describe.skip;

describeIfDb('RLS integration — quiet-hours tenancy', () => {
  let sql: Sql;
  let userAId: string;
  let userBId: string;

  const asUser = <T>(userId: string, fn: (tx: Sql) => Promise<T>) =>
    sql.begin(async (tx: Sql) => {
      await tx`SELECT set_config('app.current_user_id', ${userId}, true)`;

      return fn(tx);
    });

  // Identity-absent scope: the runAsPublic path of an unauthenticated reader.
  const asPublic = <T>(fn: (tx: Sql) => Promise<T>) => asUser('', fn);

  beforeAll(async () => {
    const postgres = await import('postgres');
    const connect = postgres.default ?? postgres;
    const ssl = /sslmode=require/.test(TEST_DB_URL!) ? 'require' : false;
    sql = connect(TEST_DB_URL!, { ssl, max: 2 });

    userAId = crypto.randomUUID();
    userBId = crypto.randomUUID();

    await sql`INSERT INTO users (id, name, email) VALUES (${userAId}, 'Quiet User A', ${`quiet-a-${userAId}@test.com`})`;
    await sql`INSERT INTO users (id, name, email) VALUES (${userBId}, 'Quiet User B', ${`quiet-b-${userBId}@test.com`})`;

    await asUser(
      userAId,
      (tx) =>
        tx`INSERT INTO quiet_hours (user_id, start_minute, end_minute)
           VALUES (${userAId}, 1380, 420)`,
    );
  });

  afterAll(async () => {
    if (sql) {
      // quiet_hours cascades from users.
      await sql`DELETE FROM users WHERE id IN (${userAId}, ${userBId})`;
      await sql.end();
    }
  });

  it('the harness is meaningful: non-superuser role, RLS ENABLED + FORCED', async () => {
    const [role] =
      await sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`;

    expect(role.rolsuper).toBe(false);
    expect(role.rolbypassrls).toBe(false);

    const [row] = await sql`
      SELECT relrowsecurity, relforcerowsecurity
      FROM pg_class WHERE relname = 'quiet_hours'`;

    expect(row.relrowsecurity).toBe(true);
    expect(row.relforcerowsecurity).toBe(true);
  });

  it('per-user isolation: A reads their own window, B reads none of it', async () => {
    const aRows = await asUser(
      userAId,
      (tx) => tx`SELECT start_minute, end_minute FROM quiet_hours`,
    );

    expect(aRows.length).toBe(1);
    expect([aRows[0].start_minute, aRows[0].end_minute]).toEqual([1380, 420]);

    const bRows = await asUser(userBId, (tx) => tx`SELECT * FROM quiet_hours`);

    expect(bRows.length).toBe(0);

    const bTargeted = await asUser(
      userBId,
      (tx) => tx`SELECT * FROM quiet_hours WHERE user_id = ${userAId}`,
    );

    expect(bTargeted.length).toBe(0);
  });

  it('the public identity reads nothing', async () => {
    const rows = await asPublic((tx) => tx`SELECT * FROM quiet_hours`);

    expect(rows.length).toBe(0);
  });

  it('a cross-tenant write and clear change nothing', async () => {
    const updated = await asUser(
      userBId,
      (tx) =>
        tx`UPDATE quiet_hours SET start_minute = 0 WHERE user_id = ${userAId} RETURNING user_id`,
    );

    expect(updated.length).toBe(0);

    const deleted = await asUser(
      userBId,
      (tx) =>
        tx`DELETE FROM quiet_hours WHERE user_id = ${userAId} RETURNING user_id`,
    );

    expect(deleted.length).toBe(0);

    const [row] = await asUser(
      userAId,
      (tx) => tx`SELECT start_minute, end_minute FROM quiet_hours`,
    );

    expect([row.start_minute, row.end_minute]).toEqual([1380, 420]);
  });

  it('a user cannot forge a window owned by someone else', async () => {
    await expect(
      asUser(
        userBId,
        (tx) =>
          tx`INSERT INTO quiet_hours (user_id, start_minute, end_minute) VALUES (${userAId}, 60, 120)`,
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('a user cannot hand their own window to another user', async () => {
    await asUser(
      userBId,
      (tx) =>
        tx`INSERT INTO quiet_hours (user_id, start_minute, end_minute) VALUES (${userBId}, 60, 120)`,
    );

    await expect(
      asUser(
        userBId,
        (tx) =>
          tx`UPDATE quiet_hours SET user_id = ${userAId} WHERE user_id = ${userBId}`,
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it.each([
    ['off the grid', 1, 420, 'quiet_hours_start_minute_check'],
    ['negative', -15, 420, 'quiet_hours_start_minute_check'],
    ['out of range', 60, 1440, 'quiet_hours_end_minute_check'],
    ['off the grid end', 60, 425, 'quiet_hours_end_minute_check'],
    ['equal', 420, 420, 'quiet_hours_bounds_differ_check'],
  ])(
    'the datastore rejects a direct write with %s bounds',
    async (_, start, end, constraint) => {
      const id = crypto.randomUUID();
      await sql`INSERT INTO users (id, name, email) VALUES (${id}, 'Quiet Check', ${`quiet-c-${id}@test.com`})`;

      try {
        await expect(
          asUser(
            id,
            (tx) =>
              tx`INSERT INTO quiet_hours (user_id, start_minute, end_minute) VALUES (${id}, ${start}, ${end})`,
          ),
        ).rejects.toMatchObject({
          code: '23514',
          constraint_name: constraint,
        });
      } finally {
        await sql`DELETE FROM users WHERE id = ${id}`;
      }
    },
  );
});
