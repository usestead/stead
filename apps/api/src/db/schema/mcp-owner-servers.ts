import { InferSelectModel, sql } from 'drizzle-orm';
import {
  check,
  integer,
  pgTable,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { timestamptz } from './columns';
import { users } from './auth';
import { ownerPolicy } from './mcp-oauth-logins';
import { storedCredentials } from './stored-credentials';

/** How an owner-declared server authenticates (add-owner-mcp-oauth L3). */
export type McpOwnerServerAuthMode = 'oauth' | 'none' | 'header';

// The remote MCP servers that an owner declares (add-owner-mcp-oauth D9,
// D10). A `header` declaration references its one header value row; the
// purge can delete that row, so the reference becomes null and the
// declaration stays (`header_missing`). The header name is kept here too, so
// a read decrypts nothing and a purged declaration still shows its name.
//
// NOTE: `.enableRLS()` only emits ENABLE. The migration ALSO issues
// `FORCE ROW LEVEL SECURITY`. Re-add FORCE if this is regenerated.
export const mcpOwnerServers = pgTable(
  'mcp_owner_servers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerUserId: text('owner_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    url: text('url').notNull(),
    authMode: text('auth_mode').$type<McpOwnerServerAuthMode>().notNull(),
    headerName: text('header_name'),
    headerCredentialId: uuid('header_credential_id').references(
      () => storedCredentials.id,
      { onDelete: 'set null' },
    ),
    /** The grant key an `oauth` declaration last logged in with: the canonical resource and the exact issuer. */
    resource: text('resource'),
    issuer: text('issuer'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (table) => [
    // Names are unique for their owner in any ASCII case; a server id is ASCII.
    uniqueIndex('mcp_owner_servers_name_unique').on(
      table.ownerUserId,
      sql`lower(${table.name})`,
    ),
    uniqueIndex('mcp_owner_servers_header_unique')
      .on(table.headerCredentialId)
      .where(sql`${table.headerCredentialId} is not null`),
    check(
      'mcp_owner_servers_auth_mode_check',
      sql`${table.authMode} in ('oauth', 'none', 'header')`,
    ),
    check(
      'mcp_owner_servers_header_check',
      sql`(${table.authMode} = 'header') = (${table.headerName} is not null) and (${table.authMode} = 'header' or ${table.headerCredentialId} is null)`,
    ),
    check(
      'mcp_owner_servers_grant_key_check',
      sql`(${table.resource} is null) = (${table.issuer} is null) and (${table.authMode} = 'oauth' or ${table.resource} is null)`,
    ),
    ownerPolicy('mcp_owner_servers_owner', table.ownerUserId),
  ],
).enableRLS();

export type McpOwnerServerRow = InferSelectModel<typeof mcpOwnerServers>;

// The declaration generation of one owner: every create, update, and delete
// of a declaration raises it in the same transaction, so a per-Chat client
// set keyed by an older generation is discarded at its next start (D9).
//
// NOTE: `.enableRLS()` only emits ENABLE. The migration ALSO issues
// `FORCE ROW LEVEL SECURITY`. Re-add FORCE if this is regenerated.
export const mcpOwnerServerLists = pgTable(
  'mcp_owner_server_lists',
  {
    ownerUserId: text('owner_user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    generation: integer('generation').notNull(),
  },
  (table) => [ownerPolicy('mcp_owner_server_lists_owner', table.ownerUserId)],
).enableRLS();
