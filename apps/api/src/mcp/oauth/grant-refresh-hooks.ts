import { discoverAuthorizationServerMetadata } from '@modelcontextprotocol/client';

import type { McpGrantStoreDeps } from '../../credential-store/mcp-grant-store';
import type { McpGrantSecret } from '../../credential-store/mcp-grants';
import { mcpGrantExchange } from './grant-exchange';
import { oauthFetchLike } from './oauth-http';
import type { McpRefreshFetches } from './refresh-fetches';
import { revokeRefreshToken, type RevocationClient } from './revocation';

export type McpGrantRefreshDeps = {
  /** The fetches of refreshes and revocations, owned by this object's owner. */
  readonly fetches: McpRefreshFetches;
  /** The recorded client's credentials, from configuration or the stored registration. */
  readonly client: (grant: McpGrantSecret) => Promise<RevocationClient>;
  /** Adds a token to the protected values before it is used. */
  readonly protect: (value: string) => void;
  readonly now?: () => number;
};

/**
 * The requests of a refresh for `McpGrantStore`: the exchange, and the
 * revocation of a token that no row took. Every request goes through a fetch
 * that the owner of `fetches` holds, so no connection can abort one.
 */
export function mcpGrantRefresh(
  deps: McpGrantRefreshDeps,
): Pick<McpGrantStoreDeps, 'exchange' | 'discard'> {
  const client = async (grant: McpGrantSecret) => {
    const found = await deps.client(grant);

    if (found.clientSecret !== undefined) deps.protect(found.clientSecret);

    return found;
  };

  return {
    exchange: mcpGrantExchange({
      fetch: (grant) => deps.fetches.fetchFor(grant),
      client,
      protect: deps.protect,
      now: deps.now ?? Date.now,
    }),
    discard: (secret: McpGrantSecret) =>
      revokeDiscarded(deps.fetches, client, secret),
  };
}

/**
 * Revokes, best effort, a token that a refresh returned after its row was
 * deleted or replaced. The token is never stored and no failure is reported.
 * The metadata is fetched fresh, so its issuer must equal the recorded one
 * exactly before the refresh token and the client secret go to its endpoint.
 */
async function revokeDiscarded(
  fetches: McpRefreshFetches,
  client: (grant: McpGrantSecret) => Promise<RevocationClient>,
  secret: McpGrantSecret,
): Promise<void> {
  if (secret.refreshToken === undefined) return;

  try {
    const send = fetches.fetchFor(secret);

    const metadata = await discoverAuthorizationServerMetadata(secret.issuer, {
      fetchFn: oauthFetchLike(send, 'return'),
      skipIssuerValidation: true,
    });

    if (metadata?.issuer !== secret.issuer) return;

    await revokeRefreshToken({
      metadata,
      refreshToken: secret.refreshToken,
      client: await client(secret),
      fetch: send,
    });
  } catch {
    // Nothing more to do: the token was never stored.
  }
}
