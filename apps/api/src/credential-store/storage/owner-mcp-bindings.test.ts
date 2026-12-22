import { getTableName, SQL, type Table } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';

import type { mcpGrantBindings } from '../../db/schema';
import { OwnerMcpBindings } from './owner-mcp-bindings';

const dialect = new PgDialect();
const OWNER = 'owner-a';
const ROOT = { machine: 'devl', rootPath: '/srv/work' };

type Statement = {
  readonly op: 'select' | 'delete' | 'insert';
  readonly table: string;
  where?: string;
  params?: Array<unknown>;
  values?: typeof mcpGrantBindings.$inferInsert;
  onConflict?: boolean;
  lock?: string;
};

/** Records each statement; a select answers `selected`. */
function setup(selected: ReadonlyArray<{ readonly id: string }> = []) {
  const statements: Array<Statement> = [];

  const where = (statement: Statement) => (condition: SQL) => {
    const rendered = dialect.sqlToQuery(condition);

    statement.where = rendered.sql;
    statement.params = rendered.params;

    return Object.assign(Promise.resolve(selected), {
      limit: () => Promise.resolve(selected.slice(0, 1)),
      orderBy: () => Promise.resolve(selected),
      for: (strength: string) => {
        statement.lock = strength;

        return Promise.resolve(selected);
      },
    });
  };

  const record = (op: Statement['op'], table: Table) => {
    const statement: Statement = { op, table: getTableName(table) };

    statements.push(statement);

    return statement;
  };

  const tx = {
    execute: () => Promise.resolve([]),
    select: () => ({
      from: (table: Table) => ({ where: where(record('select', table)) }),
    }),
    delete: (table: Table) => ({ where: where(record('delete', table)) }),
    insert: (table: Table) => ({
      values: (values: typeof mcpGrantBindings.$inferInsert) => {
        const statement = record('insert', table);

        statement.values = values;

        return {
          onConflictDoNothing: () => {
            statement.onConflict = true;

            return Promise.resolve();
          },
        };
      },
    }),
  };

  const db = {
    transaction: <T>(work: (inner: typeof tx) => Promise<T>) => work(tx),
  };

  return { bindings: new OwnerMcpBindings(asDatabase(db)), statements };
}

function asDatabase<D>(double: D): never {
  // SAFETY: the double implements the database members the store calls.
  // eslint-disable-next-line typescript/no-unsafe-type-assertion
  return double as never;
}

const KEY = {
  resource: 'https://mcp.example/mcp/',
  issuer: 'https://auth.example',
};

describe('OwnerMcpBindings', () => {
  it('lists the bindings of the owner', async () => {
    const test = setup([{ id: 'b1' }, { id: 'b2' }]);

    await expect(test.bindings.list(OWNER)).resolves.toEqual([
      { id: 'b1' },
      { id: 'b2' },
    ]);
    expect(test.statements[0]).toMatchObject({
      where: '"mcp_grant_bindings"."owner_user_id" = $1',
      params: [OWNER],
    });
  });

  it('reads the bindings of one root and the canonical grant key under the grant lock', async () => {
    const test = setup([{ id: 'b1' }]);
    const seen: Array<ReadonlyArray<unknown>> = [];

    await test.bindings.confirm(
      OWNER,
      {
        ...ROOT,
        serverName: 'docs',
        key: KEY,
        digest: { digest: 'd', keyId: 'k' },
      },
      (rows) => {
        seen.push(rows);

        return [];
      },
    );

    expect(test.statements[0]).toMatchObject({
      table: 'stored_credentials',
      lock: 'update',
    });
    expect(test.statements[1]).toMatchObject({
      op: 'select',
      table: 'mcp_grant_bindings',
      where:
        '(("mcp_grant_bindings"."owner_user_id" = $1) and ("mcp_grant_bindings"."machine" = $2) and ("mcp_grant_bindings"."root_path" = $3) and ("mcp_grant_bindings"."resource" = $4) and ("mcp_grant_bindings"."issuer" = $5))',
      params: [
        OWNER,
        'devl',
        '/srv/work',
        'https://mcp.example/mcp',
        'https://auth.example',
      ],
    });
    expect(seen).toEqual([[{ id: 'b1' }]]);
  });

  it('writes nothing without an owner grant of the key', async () => {
    const test = setup();

    await expect(
      test.bindings.confirm(
        OWNER,
        {
          ...ROOT,
          serverName: 'docs',
          key: KEY,
          digest: { digest: 'd', keyId: 'k' },
        },
        () => ['old-1'],
      ),
    ).resolves.toBe(false);
    expect(test.statements).toEqual([
      {
        op: 'select',
        table: 'stored_credentials',
        where:
          '(("stored_credentials"."service" = $1) and ("stored_credentials"."kind" = $2) and ("stored_credentials"."owner_user_id" = $3) and ("stored_credentials"."resource" = $4) and ("stored_credentials"."issuer" = $5))',
        params: [
          'mcp',
          'oauth',
          OWNER,
          'https://mcp.example/mcp',
          'https://auth.example',
        ],
        lock: 'update',
      },
    ]);
  });

  it('deletes the superseded bindings of the owner, then writes the new one', async () => {
    const test = setup([{ id: 'grant-1' }]);

    await test.bindings.confirm(
      OWNER,
      {
        ...ROOT,
        serverName: 'docs',
        key: KEY,
        digest: { digest: 'd', keyId: 'k' },
      },
      () => ['old-1', 'old-2'],
    );

    expect(test.statements.slice(2)).toEqual([
      {
        op: 'delete',
        table: 'mcp_grant_bindings',
        where:
          '(("mcp_grant_bindings"."owner_user_id" = $1) and ("mcp_grant_bindings"."id" in ($2, $3)))',
        params: [OWNER, 'old-1', 'old-2'],
      },
      {
        op: 'insert',
        table: 'mcp_grant_bindings',
        values: {
          ownerUserId: OWNER,
          ...ROOT,
          serverName: 'docs',
          resource: 'https://mcp.example/mcp',
          issuer: 'https://auth.example',
          definitionDigest: 'd',
          digestKeyId: 'k',
        },
        onConflict: true,
      },
    ]);
  });

  it('deletes nothing first when nothing is superseded', async () => {
    const test = setup([{ id: 'grant-1' }]);

    await test.bindings.confirm(
      OWNER,
      {
        ...ROOT,
        serverName: 'docs',
        key: KEY,
        digest: { digest: 'd', keyId: 'k' },
      },
      () => [],
    );

    expect(test.statements.map(({ op }) => op)).toEqual([
      'select',
      'select',
      'insert',
    ]);
  });

  it('finds nothing to disconnect for an id the owner does not hold', async () => {
    const test = setup();

    await expect(test.bindings.disconnect(OWNER, 'b1')).resolves.toBe(false);
    expect(test.statements.map(({ op }) => op)).toEqual(['select']);
  });

  it('deletes the logins of the target and key first, then the binding', async () => {
    const binding = {
      id: 'b1',
      ...ROOT,
      serverName: 'docs',
      resource: 'https://mcp.example/mcp',
      issuer: 'https://auth.example',
    };

    const test = setup([binding]);

    await expect(test.bindings.disconnect(OWNER, 'b1')).resolves.toBe(true);
    expect(test.statements.slice(1)).toEqual([
      {
        op: 'delete',
        table: 'mcp_oauth_logins',
        where:
          '(("mcp_oauth_logins"."owner_user_id" = $1) and ("mcp_oauth_logins"."machine" = $2) and ("mcp_oauth_logins"."root_path" = $3) and ("mcp_oauth_logins"."resource_key" = $4) and ("mcp_oauth_logins"."issuer" = $5))',
        params: [
          OWNER,
          'devl',
          '/srv/work',
          'https://mcp.example/mcp',
          'https://auth.example',
        ],
      },
      {
        op: 'delete',
        table: 'mcp_grant_bindings',
        where:
          '(("mcp_grant_bindings"."owner_user_id" = $1) and ("mcp_grant_bindings"."machine" = $2) and ("mcp_grant_bindings"."root_path" = $3) and ("mcp_grant_bindings"."server_name" = $4) and ("mcp_grant_bindings"."resource" = $5) and ("mcp_grant_bindings"."issuer" = $6))',
        params: [
          OWNER,
          'devl',
          '/srv/work',
          'docs',
          'https://mcp.example/mcp',
          'https://auth.example',
        ],
      },
    ]);
  });
});
