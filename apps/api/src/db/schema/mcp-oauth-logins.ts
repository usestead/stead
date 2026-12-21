import { InferSelectModel, sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  check,
  integer,
  jsonb,
  pgPolicy,
  pgTable,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { bytea, timestamptz } from './columns';
import { users } from './auth';
import { chats } from './chats';

/** The source of the client a login uses (see `mcp/oauth/client-registry.ts`). */
export type McpLoginClientSource = 'configured' | 'document' | 'registered';

/** An owner row is visible and writable only under its owner's identity (T8). */
export function ownerPolicy(name: string, owner: AnyPgColumn) {
  return pgPolicy(name, {
    for: 'all',
    using: sql`${owner} = current_setting('app.current_user_id', true)`,
    withCheck: sql`${owner} = current_setting('app.current_user_id', true)`,
  });
}

// One pending owner login of an MCP server (add-owner-mcp-oauth D6). The
// `state` is stored only as its SHA-256; the PKCE verifier is sealed with the
// Credential keys. The row also keeps what discovery found at the start, so
// the completion exchanges the code with the endpoints the owner consented to
// and never discovers again. An installation login has no row.
//
// NOTE: `.enableRLS()` only emits ENABLE. The migration ALSO issues
// `FORCE ROW LEVEL SECURITY`. Re-add FORCE if this is regenerated.
export const mcpOAuthLogins = pgTable(
  'mcp_oauth_logins',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerUserId: text('owner_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    stateHash: text('state_hash').notNull(),
    serverName: text('server_name').notNull(),
    /** The exact resource, as sent on the wire. */
    resource: text('resource').notNull(),
    /** The canonical resource, as the grant row keys it. */
    resourceKey: text('resource_key').notNull(),
    issuer: text('issuer').notNull(),
    /** The authorization server metadata that discovery read at the start. */
    issuerMetadata: jsonb('issuer_metadata').notNull(),
    redirectUri: text('redirect_uri').notNull(),
    clientSource: text('client_source').$type<McpLoginClientSource>().notNull(),
    clientId: text('client_id').notNull(),
    tokenEndpointAuthMethod: text('token_endpoint_auth_method').notNull(),
    registrationId: uuid('registration_id'),
    registrationVersion: bigint('registration_version', { mode: 'number' }),
    verifierKeyId: text('verifier_key_id').notNull(),
    verifier: bytea('verifier').notNull(),
    definitionDigest: text('definition_digest').notNull(),
    digestKeyId: text('digest_key_id').notNull(),
    /** The grant of the key at the start, or null for none. */
    grantId: uuid('grant_id'),
    grantGeneration: integer('grant_generation'),
    /** The binding target of a Workspace login: null for a declaration. */
    machine: text('machine'),
    rootPath: text('root_path'),
    /** The Chat that the callback page links back to. */
    chatId: uuid('chat_id').references(() => chats.id, {
      onDelete: 'cascade',
    }),
    expiresAt: timestamptz('expires_at').notNull(),
    claimedAt: timestamptz('claimed_at'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('mcp_oauth_logins_state_hash_unique').on(table.stateHash),
    check(
      'mcp_oauth_logins_client_source_check',
      sql`${table.clientSource} in ('configured', 'document', 'registered')`,
    ),
    check(
      'mcp_oauth_logins_registration_check',
      sql`(${table.registrationId} is null) = (${table.registrationVersion} is null)`,
    ),
    check(
      'mcp_oauth_logins_grant_check',
      sql`(${table.grantId} is null) = (${table.grantGeneration} is null)`,
    ),
    check(
      'mcp_oauth_logins_target_check',
      sql`(${table.machine} is null) = (${table.rootPath} is null)`,
    ),
    ownerPolicy('mcp_oauth_logins_owner', table.ownerUserId),
  ],
).enableRLS();

export type McpOAuthLoginRow = InferSelectModel<typeof mcpOAuthLogins>;

// The approval of an owner for one Workspace OAuth entry at one root
// (add-owner-mcp-oauth D8). It names the Machine and the root path, the
// canonical resource and exact issuer of the grant, and the definition digest
// with the id of the Credential key that keyed it.
//
// NOTE: `.enableRLS()` only emits ENABLE. The migration ALSO issues
// `FORCE ROW LEVEL SECURITY`. Re-add FORCE if this is regenerated.
export const mcpGrantBindings = pgTable(
  'mcp_grant_bindings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerUserId: text('owner_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    machine: text('machine').notNull(),
    rootPath: text('root_path').notNull(),
    serverName: text('server_name').notNull(),
    resource: text('resource').notNull(),
    issuer: text('issuer').notNull(),
    definitionDigest: text('definition_digest').notNull(),
    digestKeyId: text('digest_key_id').notNull(),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('mcp_grant_bindings_unique').on(
      table.ownerUserId,
      table.machine,
      table.rootPath,
      table.resource,
      table.issuer,
      table.digestKeyId,
      table.definitionDigest,
    ),
    ownerPolicy('mcp_grant_bindings_owner', table.ownerUserId),
  ],
).enableRLS();

export type McpGrantBindingRow = InferSelectModel<typeof mcpGrantBindings>;
