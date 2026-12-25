import { drizzle } from 'drizzle-orm/postgres-js';

import { type Db } from '../db/tenant-db.service';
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
