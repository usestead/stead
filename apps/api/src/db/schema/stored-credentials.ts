import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  check,
  integer,
  pgPolicy,
  pgTable,
  smallint,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { bytea, timestamptz } from './columns';
import { users } from './auth';

export type StoredCredentialService = 'static' | 'openai-codex' | 'mcp';

export type StoredCredentialKind =
  | 'api_key'
  | 'oauth'
  | 'oauth_client'
  | 'header';

export type StoredCredentialStatus = 'active' | 'needs_login';

type McpColumns = Record<
  | 'service'
  | 'kind'
  | 'name'
  | 'ownerUserId'
  | 'resource'
  | 'issuer'
  | 'grantGeneration',
  AnyPgColumn
>;

function mcpChecks(table: McpColumns) {
  return [
    // The name check above requires a name only for static and Codex rows, so
    // it cannot keep `name` null for MCP rows; this one does.
    check(
      'stored_credentials_mcp_shape_check',
      sql`${table.service} <> 'mcp' or ${table.kind} = 'header' or (${table.kind} in ('oauth', 'oauth_client') and ${table.issuer} is not null and ${table.name} is null)`,
    ),
    // The header value of one owner-declared server: `resource` is the origin
    // of its URL, which the cipher binds (add-owner-mcp-oauth D4).
    check(
      'stored_credentials_mcp_header_check',
      sql`${table.kind} <> 'header' or (${table.service} = 'mcp' and ${table.ownerUserId} is not null and ${table.resource} is not null and ${table.issuer} is null and ${table.grantGeneration} is null and ${table.name} is null)`,
    ),
    check(
      'stored_credentials_mcp_grant_check',
      sql`${table.service} <> 'mcp' or ${table.kind} <> 'oauth' or (${table.resource} is not null and ${table.grantGeneration} is not null)`,
    ),
    check(
      'stored_credentials_mcp_client_check',
      sql`${table.kind} <> 'oauth_client' or (${table.service} = 'mcp' and ${table.resource} is null and ${table.ownerUserId} is null and ${table.grantGeneration} is null)`,
    ),
    check(
      'stored_credentials_non_mcp_check',
      sql`${table.service} = 'mcp' or (${table.resource} is null and ${table.issuer} is null and ${table.grantGeneration} is null)`,
    ),
  ];
}

function mcpIndexes(table: McpColumns) {
  return [
    uniqueIndex('stored_credentials_mcp_installation_grant_unique')
      .on(table.resource, table.issuer)
      .where(
        sql`${table.service} = 'mcp' and ${table.kind} = 'oauth' and ${table.ownerUserId} is null`,
      ),
    uniqueIndex('stored_credentials_mcp_owner_grant_unique')
      .on(table.ownerUserId, table.resource, table.issuer)
      .where(
        sql`${table.service} = 'mcp' and ${table.kind} = 'oauth' and ${table.ownerUserId} is not null`,
      ),
    uniqueIndex('stored_credentials_mcp_client_unique')
      .on(table.issuer)
      .where(sql`${table.service} = 'mcp' and ${table.kind} = 'oauth_client'`),
  ];
}

type PolicyColumns = Record<'ownerUserId', AnyPgColumn>;

function credentialPolicies(table: PolicyColumns) {
  return [
    pgPolicy('stored_credentials_system', {
      for: 'all',
      using: sql`${table.ownerUserId} is null and current_setting('app.credential_system', true) = '1'`,
      withCheck: sql`${table.ownerUserId} is null and current_setting('app.credential_system', true) = '1'`,
    }),
    // An owner row is visible only under its owner's identity (T8).
    pgPolicy('stored_credentials_owner', {
      for: 'all',
      using: sql`${table.ownerUserId} is not null and ${table.ownerUserId} = current_setting('app.current_user_id', true)`,
      withCheck: sql`${table.ownerUserId} is not null and ${table.ownerUserId} = current_setting('app.current_user_id', true)`,
    }),
    // Only `credential:rotate-keys` sets the re-key marker: it reads and
    // re-encrypts owner rows, and can neither insert nor delete one (T13).
    pgPolicy('stored_credentials_rekey_select', {
      for: 'select',
      using: sql`${table.ownerUserId} is not null and current_setting('app.credential_rekey', true) = '1'`,
    }),
    pgPolicy('stored_credentials_rekey_update', {
      for: 'update',
      using: sql`${table.ownerUserId} is not null and current_setting('app.credential_rekey', true) = '1'`,
      withCheck: sql`${table.ownerUserId} is not null and current_setting('app.credential_rekey', true) = '1'`,
    }),
  ];
}

export const storedCredentials = pgTable(
  'stored_credentials',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerUserId: text('owner_user_id').references(() => users.id, {
      onDelete: 'cascade',
    }),
    name: text('name'),
    service: text('service').$type<StoredCredentialService>().notNull(),
    kind: text('kind').$type<StoredCredentialKind>().notNull(),
    status: text('status')
      .$type<StoredCredentialStatus>()
      .notNull()
      .default('active'),
    version: bigint('version', { mode: 'number' }).notNull().default(1),
    keyId: text('key_id').notNull(),
    payloadFormat: smallint('payload_format').notNull(),
    payload: bytea('payload').notNull(),
    expiresAt: timestamptz('expires_at'),
    accountLabel: text('account_label'),
    /** The canonical resource of an MCP grant (see `credential-store/storage/mcp-grant-key.ts`). */
    resource: text('resource'),
    /** The exact issuer string of an MCP grant or client registration. */
    issuer: text('issuer'),
    /** Changes with each login of an MCP grant; a refresh keeps it. */
    grantGeneration: integer('grant_generation'),
    refreshOwner: text('refresh_owner'),
    refreshLeaseUntil: timestamptz('refresh_lease_until'),
    exchangeVersion: bigint('exchange_version', { mode: 'number' }),
    exchangeStartedAt: timestamptz('exchange_started_at'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (table) => [
    check(
      'stored_credentials_service_check',
      sql`${table.service} in ('static', 'openai-codex', 'mcp')`,
    ),
    check(
      'stored_credentials_kind_check',
      sql`${table.kind} in ('api_key', 'oauth', 'oauth_client', 'header')`,
    ),
    check(
      'stored_credentials_status_check',
      sql`${table.status} in ('active', 'needs_login')`,
    ),
    check(
      'stored_credentials_name_check',
      sql`${table.service} not in ('static', 'openai-codex') or ${table.name} is not null`,
    ),
    ...mcpChecks(table),
    uniqueIndex('stored_credentials_installation_name_unique')
      .on(table.name)
      .where(sql`${table.ownerUserId} is null and ${table.name} is not null`),
    ...mcpIndexes(table),
    ...credentialPolicies(table),
  ],
).enableRLS();
