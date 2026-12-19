import type { McpGrantStoreDeps } from '../../credential-store/mcp-grant-store';
import type { McpGrantSecret } from '../../credential-store/mcp-grants';
import type { McpEgressSource, McpFetchFunction } from '../egress/mcp-fetch';
import { discoverMcpOAuth } from './discovery';
import { mcpGrantExchange } from './grant-exchange';
import type { McpRefreshFetches } from './refresh-fetches';
import { revokeRefreshToken, type RevocationClient } from './revocation';

export type McpGrantRefreshDeps = {
  /** The fetches of refreshes and revocations, owned by this object's owner. */
  readonly fetches: McpRefreshFetches;
  /** The entry these hooks serve: its admission, and no other entry's, applies to every request. */
  readonly source: McpEgressSource;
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

  // Called per request, inside each request's failure handling.
  const fetch = () => deps.fetches.fetchFor(deps.source);

  return {
    exchange: mcpGrantExchange({
      fetch,
      client,
      protect: deps.protect,
      now: deps.now ?? Date.now,
    }),
    discard: (answer, held) => revokeDiscarded(fetch, client, answer, held),
  };
}

/**
 * Revokes, best effort, a token that a refresh returned after its row was
 * deleted or replaced. The token is never stored and no failure is reported.
 * A refresh token that a stored row may still hold is left live: an answer
 * that kept the sent one, or one that a later refresh kept, still serves.
 * The metadata is discovered fresh as a login discovers it, so its issuer
 * equals the recorded one exactly, and an OpenID document keeps its
 * revocation endpoint, before the refresh token and the client secret go to
 * that endpoint.
 */
async function revokeDiscarded(
  fetchFor: () => McpFetchFunction,
  client: (grant: McpGrantSecret) => Promise<RevocationClient>,
  secret: McpGrantSecret,
  held: ReadonlyArray<McpGrantSecret>,
): Promise<void> {
  if (
    secret.refreshToken === undefined ||
    held.some(({ refreshToken }) => refreshToken === secret.refreshToken)
  )
    return;

  try {
    const send = fetchFor();

    const { metadata } = await discoverMcpOAuth({
      serverUrl: secret.resource,
      authorizationServer: secret.issuer,
      fetch: send,
    });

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
