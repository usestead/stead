import type { McpClientRegistrations } from '../../credential-store/mcp-client-registrations';
import type {
  McpGrantSecret,
  OwnerMcpGrants,
} from '../../credential-store/mcp-grants';
import type {
  McpPrivateHost,
  SteadConfig,
} from '../../instance-config/stead-config';
import type { ResolveHost } from '../../web/egress';
import { createMcpFetch } from '../egress/mcp-fetch';
import { clientCredentialsOf } from '../oauth/client-credentials';
import { discoverMcpOAuth } from '../oauth/discovery';
import { revokeRefreshToken } from '../oauth/revocation';

export type OwnerRevocation =
  | 'confirmed'
  | 'failed'
  | 'not_listed'
  | 'not_attempted';

export type OwnerGrantDisconnectDeps = {
  readonly grants: Pick<OwnerMcpGrants, 'remove'>;
  readonly registrations: Pick<McpClientRegistrations, 'find'>;
  readonly clients: SteadConfig['mcpOAuth']['clients'];
  readonly privateHosts: ReadonlyArray<McpPrivateHost>;
  readonly resolve: ResolveHost;
  /** Adds the token to the protected values before it is sent. */
  readonly protect: (value: string) => void;
};

/**
 * Revokes the refresh token of a deleted owner grant, best effort. It is the
 * one request with owner Credential material outside a Run: the token goes
 * only to the revocation endpoint that the issuer's metadata names, through
 * the admitted fetch of the `owner` source, and never to the MCP server.
 */
export async function revokeOwnerGrant(
  deps: Omit<OwnerGrantDisconnectDeps, 'grants'>,
  grant: McpGrantSecret & { readonly refreshToken: string },
): Promise<OwnerRevocation> {
  deps.protect(grant.refreshToken);

  const guarded = createMcpFetch({
    mode: { kind: 'oauth-request' },
    source: { kind: 'owner' },
    privateHosts: deps.privateHosts,
    resolve: deps.resolve,
  });

  try {
    const discovery = await discoverMcpOAuth({
      serverUrl: grant.resource,
      authorizationServer: grant.issuer,
      fetch: guarded.fetch,
    });

    return await revokeRefreshToken({
      metadata: discovery.metadata,
      refreshToken: grant.refreshToken,
      client: await clientCredentialsOf(
        deps.registrations,
        deps.clients,
        { issuer: grant.issuer, clientId: grant.clientId },
        grant.tokenEndpointAuthMethod,
      ),
      fetch: guarded.fetch,
    });
  } catch {
    // A failed discovery leaves the token unconfirmed, as a failed revocation does.
    return 'failed';
  } finally {
    guarded.dispose();
  }
}

/**
 * Deletes one grant of the owner and then revokes its refresh token. An id
 * that names no grant of this owner, including another owner's grant, finds
 * nothing and sends no request.
 */
export async function disconnectOwnerGrant(
  deps: OwnerGrantDisconnectDeps,
  ownerUserId: string,
  grantId: string,
): Promise<{ readonly revocation: OwnerRevocation } | undefined> {
  const removed = await deps.grants.remove(ownerUserId, grantId);

  if (!removed.deleted) return undefined;

  const { grant } = removed;

  if (grant?.refreshToken === undefined) return { revocation: 'not_attempted' };

  return {
    revocation: await revokeOwnerGrant(deps, {
      ...grant,
      refreshToken: grant.refreshToken,
    }),
  };
}
