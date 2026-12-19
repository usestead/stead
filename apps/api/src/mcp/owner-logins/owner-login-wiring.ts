import { eq } from 'drizzle-orm';

import type { OwnerMcpLogins } from '../../credential-store/mcp-grants';
import { chats } from '../../db/schema';
import type { TenantRunner } from '../../db/tenant-db.service';
import type { McpClientRegistry } from '../oauth/client-registry';
import {
  revokeOwnerGrant,
  type OwnerGrantDisconnectDeps,
} from '../owner-grants/owner-grant-disconnect';
import type { OwnerLoginRouteDeps } from './owner-connect';
import {
  ownerLoginFetch,
  startOwnerLogin,
  type OwnerLoginDeps,
} from './owner-login';

/** The Credential keys, and the read of a Workspace entry from its Machine. */
export type OwnerLoginContext = Pick<OwnerLoginDeps, 'ring' | 'readEntry'>;

/**
 * The dependencies of an owner login. The client settings, the private
 * hosts, the resolver, and protection are those of the grant disconnect, so
 * both owner requests outside a Run use one egress configuration.
 */
export function ownerLoginDeps(
  disconnect: OwnerGrantDisconnectDeps,
  logins: OwnerMcpLogins,
  registry: McpClientRegistry,
  context: OwnerLoginContext,
): OwnerLoginDeps {
  return {
    registry,
    logins,
    registrations: disconnect.registrations,
    clients: disconnect.clients,
    ring: context.ring,
    fetchFor: (serverUrl) =>
      ownerLoginFetch(serverUrl, disconnect.privateHosts, disconnect.resolve),
    readEntry: context.readEntry,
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

/** Connect and the completion over one owner login. */
export function ownerLoginRouteDeps(
  login: OwnerLoginDeps,
  logins: Pick<OwnerMcpLogins, 'binding'>,
  tenantDb: TenantRunner,
): OwnerLoginRouteDeps {
  return {
    login,
    readEntry: login.readEntry,
    start: (request) => startOwnerLogin(login, request),
    bindings: logins,
    chatRoot: async (ownerUserId, chatId) => {
      const [row] = await tenantDb.runAs(ownerUserId, (tx) =>
        tx
          .select({ root: chats.workspaceRoot })
          .from(chats)
          .where(eq(chats.id, chatId))
          .limit(1),
      );

      return row === undefined ? undefined : row.root;
    },
  };
}
