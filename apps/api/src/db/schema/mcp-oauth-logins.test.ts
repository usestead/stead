import { SQL } from 'drizzle-orm';
import { getTableConfig, PgDialect } from 'drizzle-orm/pg-core';

import {
  mcpGrantBindings,
  mcpOAuthLogins,
  mcpOwnerServerLists,
  mcpOwnerServers,
} from './index';

const dialect = new PgDialect();

function sqlText(value: SQL | undefined): string | undefined {
  return value === undefined ? undefined : dialect.sqlToQuery(value).sql;
}

const OWNER_CHECK = (table: string) =>
  `"${table}"."owner_user_id" = current_setting('app.current_user_id', true)`;

describe('owner login and grant binding schema', () => {
  it.each([
    ['mcp_oauth_logins', mcpOAuthLogins],
    ['mcp_grant_bindings', mcpGrantBindings],
    ['mcp_owner_servers', mcpOwnerServers],
    ['mcp_owner_server_lists', mcpOwnerServerLists],
  ] as const)(
    '%s enables row-level security with one owner policy for every command',
    (name, table) => {
      const config = getTableConfig(table);

      expect(config.enableRLS).toBe(true);
      expect(
        config.policies.map((policy) => ({
          name: policy.name,
          for: policy.for,
          using: sqlText(policy.using),
          withCheck: sqlText(policy.withCheck),
        })),
      ).toEqual([
        {
          name: `${name}_owner`,
          for: 'all',
          using: OWNER_CHECK(name),
          withCheck: OWNER_CHECK(name),
        },
      ]);
    },
  );

  it('keeps a login unique by the hash of its state and pairs its optional columns', () => {
    const config = getTableConfig(mcpOAuthLogins);

    expect(config.indexes.map((index) => index.config.name)).toEqual([
      'mcp_oauth_logins_state_hash_unique',
    ]);
    expect(
      config.checks.map((check) => ({
        name: check.name,
        expression: sqlText(check.value),
      })),
    ).toEqual([
      {
        name: 'mcp_oauth_logins_client_source_check',
        expression: `"mcp_oauth_logins"."client_source" in ('configured', 'document', 'registered')`,
      },
      {
        name: 'mcp_oauth_logins_registration_check',
        expression:
          '("mcp_oauth_logins"."registration_id" is null) = ("mcp_oauth_logins"."registration_version" is null)',
      },
      {
        name: 'mcp_oauth_logins_grant_check',
        expression:
          '("mcp_oauth_logins"."grant_id" is null) = ("mcp_oauth_logins"."grant_generation" is null)',
      },
      {
        name: 'mcp_oauth_logins_target_check',
        expression:
          '("mcp_oauth_logins"."machine" is null) = ("mcp_oauth_logins"."root_path" is null)',
      },
    ]);
  });

  it('keeps a binding unique by owner, target, key, and digest under its key', () => {
    const [index] = getTableConfig(mcpGrantBindings).indexes;

    expect(index?.config.unique).toBe(true);
    expect(
      index?.config.columns.map((column) =>
        'name' in column ? column.name : undefined,
      ),
    ).toEqual([
      'owner_user_id',
      'machine',
      'root_path',
      'resource',
      'issuer',
      'digest_key_id',
      'definition_digest',
    ]);
  });
});
