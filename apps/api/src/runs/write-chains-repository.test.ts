import { drizzle } from 'drizzle-orm/postgres-js';

import { type Db } from '../db/tenant-db.service';
import { asDouble } from '../testing/support';
import { WriteChainsRepository } from './write-chains-repository';

/** Compiled by the real Drizzle builders and logged before the mock client runs. */
function makeRepository() {
  const queries: Array<{ sql: string; params: Array<unknown> }> = [];

  const db: Db = drizzle.mock({
    logger: { logQuery: (sql, params) => queries.push({ sql, params }) },
  });

  return { repository: new WriteChainsRepository(db), queries };
}

const CHARGE =
  'insert into "write_chains" ("id", "owner_user_id", "count", "created_at") ' +
  'values ($1, $2, $3, default) on conflict ("id") do update set ' +
  '"count" = "write_chains"."count" + 1';

describe('WriteChainsRepository', () => {
  it('charges in one statement that refuses at the limit', async () => {
    const { repository, queries } = makeRepository();

    await repository.charge('chain-1', 'owner-1', 100).catch(() => null);

    expect(queries).toEqual([
      {
        sql: `${CHARGE} where "write_chains"."count" < $4 returning "count"`,
        params: ['chain-1', 'owner-1', 1, 100],
      },
    ]);
  });

  it('charges with no predicate when the limit is disabled', async () => {
    const { repository, queries } = makeRepository();

    await repository.charge('chain-1', 'owner-1', null).catch(() => null);

    expect(queries).toEqual([
      {
        sql: `${CHARGE} returning "count"`,
        params: ['chain-1', 'owner-1', 1],
      },
    ]);
  });

  it.each([
    [[{ count: 7 }], 7],
    [[], 0],
  ])('counts the messages of a chain: %j', async (rows, count) => {
    const steps = { from: () => steps, where: () => Promise.resolve(rows) };
    const db = asDouble<Db>({ select: () => steps });

    expect(await new WriteChainsRepository(db).count('chain-1', 'o')).toBe(
      count,
    );
  });

  it("moves the owner's Run to a new chain", async () => {
    const { repository, queries } = makeRepository();

    await repository.startNewChain('run-1', 'owner-1').catch(() => null);

    expect(queries).toEqual([
      {
        sql:
          'update "runs" set "write_chain_id" = $1' +
          ' where (("runs"."id" = $2) and ("runs"."user_id" = $3))',
        params: [expect.stringMatching(/^[\da-f-]{36}$/u), 'run-1', 'owner-1'],
      },
    ]);
  });

  it("reads the chain of the Run that started the owner's job", async () => {
    const { repository, queries } = makeRepository();

    await repository.findByJob('job-1', 'owner-1').catch(() => null);

    expect(queries).toEqual([
      {
        sql:
          'select "runs"."write_chain_id" from "chat_jobs"' +
          ' inner join "runs" on (("runs"."id" = "chat_jobs"."run_id")' +
          ' and ("runs"."chat_id" = "chat_jobs"."chat_id"))' +
          ' where (("chat_jobs"."id" = $1) and ("chat_jobs"."owner_user_id" = $2)' +
          ' and ("runs"."user_id" = $3))',
        params: ['job-1', 'owner-1', 'owner-1'],
      },
    ]);
  });

  it("removes only the owner's chains that no Run and no item holds", async () => {
    const { repository, queries } = makeRepository();

    await repository.deleteUnheld('owner-1').catch(() => null);

    expect(queries).toEqual([
      {
        sql:
          'delete from "write_chains" where (("write_chains"."owner_user_id" = $1)' +
          ' and (not exists (select "id" from "runs"' +
          ' where "runs"."write_chain_id" = "write_chains"."id"))' +
          ' and (not exists (select "id" from "chat_deliveries"' +
          ' where "chat_deliveries"."write_chain_id" = "write_chains"."id")))',
        params: ['owner-1'],
      },
    ]);
  });
});
