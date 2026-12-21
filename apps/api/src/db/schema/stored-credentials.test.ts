import { is, SQL } from 'drizzle-orm';
import { getTableConfig, PgDialect } from 'drizzle-orm/pg-core';

import { storedCredentials } from './index';

const dialect = new PgDialect();

function sqlText(value: SQL): string {
  return dialect.sqlToQuery(value).sql;
}

describe('stored_credentials schema', () => {
  it('keeps timestamp column names and required/default behavior', () => {
    const config = getTableConfig(storedCredentials);

    const columns = Object.fromEntries(
      config.columns.map((column) => [column.name, column]),
    );

    expect(columns.created_at).toMatchObject({ notNull: true });
    expect(columns.updated_at).toMatchObject({ notNull: true });

    for (const column of [columns.created_at, columns.updated_at]) {
      if (!is(column.default, SQL))
        throw new Error('timestamp default missing');
      expect(sqlText(column.default)).toBe('now()');
    }
  });

  it('enforces the stored credential checks and installation-name uniqueness', () => {
    const config = getTableConfig(storedCredentials);

    expect(
      config.checks.map((check) => ({
        name: check.name,
        expression: sqlText(check.value),
      })),
    ).toEqual([
      {
        name: 'stored_credentials_service_check',
        expression: `"stored_credentials"."service" in ('static', 'openai-codex', 'mcp')`,
      },
      {
        name: 'stored_credentials_kind_check',
        expression: `"stored_credentials"."kind" in ('api_key', 'oauth', 'oauth_client', 'header')`,
      },
      {
        name: 'stored_credentials_status_check',
        expression: `"stored_credentials"."status" in ('active', 'needs_login')`,
      },
      {
        name: 'stored_credentials_name_check',
        expression: `"stored_credentials"."service" not in ('static', 'openai-codex') or "stored_credentials"."name" is not null`,
      },
      {
        name: 'stored_credentials_mcp_shape_check',
        expression: `"stored_credentials"."service" <> 'mcp' or "stored_credentials"."kind" = 'header' or ("stored_credentials"."kind" in ('oauth', 'oauth_client') and "stored_credentials"."issuer" is not null and "stored_credentials"."name" is null)`,
      },
      {
        name: 'stored_credentials_mcp_header_check',
        expression: `"stored_credentials"."kind" <> 'header' or ("stored_credentials"."service" = 'mcp' and "stored_credentials"."owner_user_id" is not null and "stored_credentials"."resource" is not null and "stored_credentials"."issuer" is null and "stored_credentials"."grant_generation" is null and "stored_credentials"."name" is null)`,
      },
      {
        name: 'stored_credentials_mcp_grant_check',
        expression: `"stored_credentials"."service" <> 'mcp' or "stored_credentials"."kind" <> 'oauth' or ("stored_credentials"."resource" is not null and "stored_credentials"."grant_generation" is not null)`,
      },
      {
        name: 'stored_credentials_mcp_client_check',
        expression: `"stored_credentials"."kind" <> 'oauth_client' or ("stored_credentials"."service" = 'mcp' and "stored_credentials"."resource" is null and "stored_credentials"."owner_user_id" is null and "stored_credentials"."grant_generation" is null)`,
      },
      {
        name: 'stored_credentials_non_mcp_check',
        expression: `"stored_credentials"."service" = 'mcp' or ("stored_credentials"."resource" is null and "stored_credentials"."issuer" is null and "stored_credentials"."grant_generation" is null)`,
      },
    ]);

    expect(
      config.indexes.map((index) => ({
        name: index.config.name,
        where: is(index.config.where, SQL) ? sqlText(index.config.where) : null,
      })),
    ).toEqual([
      {
        name: 'stored_credentials_installation_name_unique',
        where: `"stored_credentials"."owner_user_id" is null and "stored_credentials"."name" is not null`,
      },
      {
        name: 'stored_credentials_mcp_installation_grant_unique',
        where: `"stored_credentials"."service" = 'mcp' and "stored_credentials"."kind" = 'oauth' and "stored_credentials"."owner_user_id" is null`,
      },
      {
        name: 'stored_credentials_mcp_owner_grant_unique',
        where: `"stored_credentials"."service" = 'mcp' and "stored_credentials"."kind" = 'oauth' and "stored_credentials"."owner_user_id" is not null`,
      },
      {
        name: 'stored_credentials_mcp_client_unique',
        where: `"stored_credentials"."service" = 'mcp' and "stored_credentials"."kind" = 'oauth_client'`,
      },
    ]);
  });

  it('limits row access to the system context, the owner, and the re-key marker', () => {
    const config = getTableConfig(storedCredentials);

    expect(config.enableRLS).toBe(true);
    expect(
      config.policies.map((policy) => ({
        name: policy.name,
        for: policy.for,
        using: policy.using === undefined ? null : sqlText(policy.using),
        withCheck:
          policy.withCheck === undefined ? null : sqlText(policy.withCheck),
      })),
    ).toEqual([
      {
        name: 'stored_credentials_system',
        for: 'all',
        using: `"stored_credentials"."owner_user_id" is null and current_setting('app.credential_system', true) = '1'`,
        withCheck: `"stored_credentials"."owner_user_id" is null and current_setting('app.credential_system', true) = '1'`,
      },
      {
        name: 'stored_credentials_owner',
        for: 'all',
        using: `"stored_credentials"."owner_user_id" is not null and "stored_credentials"."owner_user_id" = current_setting('app.current_user_id', true)`,
        withCheck: `"stored_credentials"."owner_user_id" is not null and "stored_credentials"."owner_user_id" = current_setting('app.current_user_id', true)`,
      },
      {
        name: 'stored_credentials_rekey_select',
        for: 'select',
        using: `"stored_credentials"."owner_user_id" is not null and current_setting('app.credential_rekey', true) = '1'`,
        withCheck: null,
      },
      {
        name: 'stored_credentials_rekey_update',
        for: 'update',
        using: `"stored_credentials"."owner_user_id" is not null and current_setting('app.credential_rekey', true) = '1'`,
        withCheck: `"stored_credentials"."owner_user_id" is not null and current_setting('app.credential_rekey', true) = '1'`,
      },
    ]);
  });
});
