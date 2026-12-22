import { and, eq } from 'drizzle-orm';

import type { OwnerMcpServers } from '../../credential-store/mcp-grants';
import { chats } from '../../db/schema';
import type { TenantRunner } from '../../db/tenant-db.service';
import {
  revokeOwnerGrant,
  type OwnerGrantDisconnectDeps,
} from '../owner-grants/owner-grant-disconnect';
import type { InstanceConfigReader } from '../../instance-config/instance-config.service';
import type { OwnerBindingDeps } from './owner-binding';
import type { OwnerLoginRouteDeps } from './owner-connect';
import {
  ownerLoginFetch,
  startOwnerLogin,
  type OwnerLoginDeps,
  type OwnerLoginEntry,
} from './owner-login';

/** The Credential keys, and the reads of a Workspace entry and of a declaration. */
export type OwnerLoginContext = Pick<
  OwnerLoginDeps,
  'ring' | 'readEntry' | 'readDeclared'
>;

/**
 * The dependencies of an owner login. The client settings, the private
 * hosts, the resolver, and protection are those of the grant disconnect, so
 * both owner requests outside a Run use one egress configuration.
 */
export function ownerLoginDeps(
  disconnect: OwnerGrantDisconnectDeps,
  logins: OwnerLoginDeps['logins'],
  registry: OwnerLoginDeps['registry'],
  context: OwnerLoginContext,
): OwnerLoginDeps {
  return {
    registry,
    logins,
    registrations: disconnect.registrations,
    clients: disconnect.clients,
    ring: context.ring,
    fetchFor: () =>
      ownerLoginFetch(disconnect.privateHosts, disconnect.resolve),
    readEntry: context.readEntry,
    readDeclared: context.readDeclared,
    discardTokens: (grant) => {
      if (grant.refreshToken === undefined) return;

      void revokeOwnerGrant(disconnect, {
        ...grant,
        refreshToken: grant.refreshToken,
      });
    },
    protect: disconnect.protect,
    now: Date.now,
  };
}

/** The `oauth` declaration of this exact name, as a login compares it at its completion. */
export async function readDeclaredEntry(
  servers: Pick<OwnerMcpServers, 'list'>,
  ownerUserId: string,
  serverName: string,
): Promise<OwnerLoginEntry | undefined> {
  const rows = await servers.list(ownerUserId);

  const declared = rows.find(
    ({ name, authMode }) => name === serverName && authMode === 'oauth',
  );

  return declared === undefined ? undefined : { url: declared.url };
}

/** Connect and the completion over one owner login. */
export function ownerLoginRouteDeps(
  login: OwnerLoginDeps,
  stores: Pick<OwnerLoginRouteDeps, 'bindings' | 'declarations'>,
  tenantDb: TenantRunner,
): OwnerLoginRouteDeps {
  return {
    login,
    readEntry: login.readEntry,
    start: (request) => startOwnerLogin(login, request),
    ...stores,
    chatRoot: async (ownerUserId, chatId) => {
      const [row] = await tenantDb.runAs(ownerUserId, (tx) =>
        tx
          .select({ root: chats.workspaceRoot })
          .from(chats)
          .where(and(eq(chats.id, chatId), eq(chats.ownerUserId, ownerUserId)))
          .limit(1),
      );

      return row === undefined ? undefined : row.root;
    },
  };
}

/** Confirm and disconnect of grant bindings, over the Connect steps. */
export function ownerBindingDeps(
  route: OwnerLoginRouteDeps,
  stores: Pick<OwnerBindingDeps, 'bindings' | 'grants'>,
  config: InstanceConfigReader,
): OwnerBindingDeps {
  return {
    ring: route.login.ring,
    readEntry: route.readEntry,
    chatRoot: route.chatRoot,
    ...stores,
    operatorServerIds: Object.keys(config.config.mcpServers),
  };
}
