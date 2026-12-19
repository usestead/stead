import { getTableName, sql, SQL, type Table } from 'drizzle-orm';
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

/** Records what the repository sends to its transaction, table by table. */
function setup(options: {
  selected?: Array<{
    id: string;
    resource?: string | null;
    issuer?: string | null;
  }>;
  removed?: Array<{ id: string }>;
}) {
  const executed: Array<Rendered> = [];
  const wheres: Array<Rendered> = [];
  const deletes: Array<{ table: string; where: Rendered }> = [];
  const limits: Array<number> = [];
  const order: Array<string> = [];
  const selected = options.selected ?? [];

  const tx = {
    execute: (fragment: SQL) => {
      executed.push(render(fragment));

      return Promise.resolve([]);
    },
    select: () => ({
      from: () => ({
        where: (condition: SQL | undefined) => {
          if (condition !== undefined) wheres.push(render(condition));

          return Object.assign(Promise.resolve(selected), {
            limit: (count: number) => {
              limits.push(count);

              return Promise.resolve(selected.slice(0, count));
            },
            for: (strength: string) => {
              order.push(`lock ${strength}`);

              return Promise.resolve(selected);
            },
          });
        },
      }),
    }),
    delete: (table: Table) => ({
      where: (condition: SQL | undefined) => {
        const entry = {
          table: getTableName(table),
          where: condition === undefined ? render(sql``) : render(condition),
        };

        deletes.push(entry);
        order.push(`delete ${entry.table}`);

        return Object.assign(Promise.resolve({ count: 1 }), {
          returning: () => Promise.resolve(options.removed ?? []),
        });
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
    deletes,
    limits,
    order,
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

  it('finds nothing to disconnect when no grant of the owner has the id', async () => {
    const test = setup({});

    await expect(
      test.repository.disconnect(OWNER, 'g1'),
    ).resolves.toBeUndefined();
    expect(test.executed).toEqual([IDENTITY]);
    expect(test.limits).toEqual([1]);
    expect(test.wheres).toEqual([
      {
        sql: `(((${OWNER_GRANTS})) and ("stored_credentials"."id" = $4))`,
        params: ['mcp', 'oauth', OWNER, 'g1'],
      },
    ]);
    expect(test.deletes).toEqual([]);
  });

  it('A grant disconnect removes the logins, then the bindings, then the grant', async () => {
    const test = setup({
      selected: [
        {
          id: 'g1',
          resource: 'https://mcp.example/mcp',
          issuer: 'https://auth.example',
        },
      ],
      removed: [{ id: 'g1' }],
    });

    await expect(test.repository.disconnect(OWNER, 'g1')).resolves.toEqual({
      id: 'g1',
    });
    expect(test.order).toEqual([
      'delete mcp_oauth_logins',
      'lock update',
      'delete mcp_grant_bindings',
      'delete stored_credentials',
    ]);
    expect(test.executed).toEqual([IDENTITY]);
    expect(test.deletes).toEqual([
      {
        table: 'mcp_oauth_logins',
        where: {
          sql: '(("mcp_oauth_logins"."owner_user_id" = $1) and ("mcp_oauth_logins"."resource_key" = $2) and ("mcp_oauth_logins"."issuer" = $3))',
          params: [OWNER, 'https://mcp.example/mcp', 'https://auth.example'],
        },
      },
      {
        table: 'mcp_grant_bindings',
        where: {
          sql: '(("mcp_grant_bindings"."owner_user_id" = $1) and ("mcp_grant_bindings"."resource" = $2) and ("mcp_grant_bindings"."issuer" = $3))',
          params: [OWNER, 'https://mcp.example/mcp', 'https://auth.example'],
        },
      },
      {
        table: 'stored_credentials',
        where: {
          sql: `(((${OWNER_GRANTS})) and ("stored_credentials"."id" = $4))`,
          params: ['mcp', 'oauth', OWNER, 'g1'],
        },
      },
    ]);
  });
});
