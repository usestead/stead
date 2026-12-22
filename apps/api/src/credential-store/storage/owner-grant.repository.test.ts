import { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';

import { OwnerGrantRepository } from './owner-grant.repository';

const dialect = new PgDialect();

type Rendered = { sql: string; params: Array<unknown> };

const OWNER = 'owner-a';

const IDENTITY = {
  sql: "select set_config('app.current_user_id', $1, true)",
  params: [OWNER],
};

const OWNER_GRANTS =
  '("stored_credentials"."service" = $1) and ("stored_credentials"."kind" = $2) and ("stored_credentials"."owner_user_id" = $3)';

function render(fragment: SQL): Rendered {
  const { sql, params } = dialect.sqlToQuery(fragment);

  return { sql, params };
}

/** Records what the repository sends to its transaction. */
function setup(options: {
  selected?: Array<{ id: string }>;
  deleted?: number;
}) {
  const executed: Array<Rendered> = [];
  const wheres: Array<Rendered> = [];
  const limits: Array<number> = [];
  const selected = options.selected ?? [];

  const where = (condition: SQL | undefined) => {
    if (condition !== undefined) wheres.push(render(condition));
  };

  const tx = {
    execute: (fragment: SQL) => {
      executed.push(render(fragment));

      return Promise.resolve([]);
    },
    select: () => ({
      from: () => ({
        where: (condition: SQL | undefined) => {
          where(condition);

          return Object.assign(Promise.resolve(selected), {
            limit: (count: number) => {
              limits.push(count);

              return Promise.resolve(selected.slice(0, count));
            },
          });
        },
      }),
    }),
    delete: () => ({
      where: (condition: SQL | undefined) => {
        where(condition);

        return Promise.resolve({ count: options.deleted ?? 0 });
      },
    }),
  };

  const db = {
    transaction: <T>(work: (inner: typeof tx) => Promise<T>) => work(tx),
  };

  return {
    repository: new OwnerGrantRepository(asDatabase(db)),
    executed,
    wheres,
    limits,
  };
}

function asDatabase<D>(double: D): never {
  // SAFETY: the double implements the database members the repository calls.
  // eslint-disable-next-line typescript/no-unsafe-type-assertion
  return double as never;
}

describe('OwnerGrantRepository', () => {
  it('lists the MCP grants of the owner on the owner lane', async () => {
    const test = setup({ selected: [{ id: 'g1' }] });

    await expect(test.repository.list(OWNER)).resolves.toEqual([{ id: 'g1' }]);
    expect(test.executed).toEqual([IDENTITY]);
    expect(test.wheres).toEqual([
      { sql: `(${OWNER_GRANTS})`, params: ['mcp', 'oauth', OWNER] },
    ]);
  });

  it('finds one grant by id on the owner lane', async () => {
    const test = setup({ selected: [{ id: 'g1' }, { id: 'g2' }] });

    await expect(test.repository.find(OWNER, 'g1')).resolves.toEqual({
      id: 'g1',
    });
    expect(test.executed).toEqual([IDENTITY]);
    expect(test.limits).toEqual([1]);
    expect(test.wheres).toEqual([
      {
        sql: `(((${OWNER_GRANTS})) and ("stored_credentials"."id" = $4))`,
        params: ['mcp', 'oauth', OWNER, 'g1'],
      },
    ]);
  });

  it('finds nothing when no row is visible', async () => {
    const test = setup({});

    await expect(test.repository.find(OWNER, 'g1')).resolves.toBeUndefined();
  });

  it.each([
    [1, true],
    [0, false],
  ])(
    'deletes at the version it read (%i row) on the owner lane',
    async (count, deleted) => {
      const test = setup({ deleted: count });

      await expect(
        test.repository.delete(OWNER, { id: 'g1', expectedVersion: 4 }),
      ).resolves.toBe(deleted);
      expect(test.executed).toEqual([IDENTITY]);
      expect(test.wheres).toEqual([
        {
          sql: `(((${OWNER_GRANTS})) and ("stored_credentials"."id" = $4 and "stored_credentials"."version" = $5))`,
          params: ['mcp', 'oauth', OWNER, 'g1', 4],
        },
      ]);
    },
  );
});
