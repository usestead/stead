import { discoverAuthorizationServerMetadata } from '@modelcontextprotocol/client';

import type {
  McpAccessGrant,
  McpGrantStore,
  McpRefreshHooks,
} from '../../credential-store/mcp-grant-store';
import type { McpGrantSecret } from '../../credential-store/mcp-grants';
import { mcpGrantExchange } from './grant-exchange';
import { oauthFetchLike } from './oauth-http';
import type { RefreshServer, McpRefreshFetches } from './refresh-fetches';
import { revokeRefreshToken, type RevocationClient } from './revocation';

type Key = { readonly resource: string; readonly issuer: string };

export type McpGrantAccessDeps = {
  readonly store: McpGrantStore;
  /** The fetches of refreshes and revocations, owned by this object's owner. */
  readonly fetches: McpRefreshFetches;
  /** The recorded client's credentials, from configuration or the stored registration. */
  readonly client: (grant: McpGrantSecret) => Promise<RevocationClient>;
  /** Adds a token to the protected values before it is used. */
  readonly protect: (value: string) => void;
  readonly now?: () => number;
};

/**
 * The grant store with the requests of a refresh attached: the exchange, and
 * the revocation of a token that no row took. Every request goes through a
 * fetch that the owner of `fetches` holds, so no connection can abort one.
 */
export class McpGrantAccess {
  private readonly hooks: McpRefreshHooks;

  constructor(private readonly deps: McpGrantAccessDeps) {
    const client = async (grant: McpGrantSecret) => {
      const found = await deps.client(grant);

      if (found.clientSecret !== undefined) deps.protect(found.clientSecret);

      return found;
    };

    this.hooks = {
      exchange: mcpGrantExchange({
        fetch: (grant) => deps.fetches.fetchFor(grant),
        client,
        protect: deps.protect,
        now: deps.now ?? Date.now,
      }),
      discard: (secret) => this.revokeDiscarded(secret, client),
    };
  }

  /** Names the operator entry that a grant key serves. */
  register(key: Key, server: RefreshServer): void {
    this.deps.fetches.register(key, server);
  }

  current(key: Key): Promise<McpAccessGrant> {
    return this.deps.store.current(key, this.hooks);
  }

  recover(key: Key, rejected: string): Promise<McpAccessGrant> {
    return this.deps.store.recover(key, rejected, this.hooks);
  }

  markNeedsLogin(grant: McpAccessGrant): Promise<void> {
    return this.deps.store.markNeedsLogin(grant);
  }

  recordChallengeScope(grant: McpAccessGrant, scope: string): Promise<void> {
    return this.deps.store.recordChallengeScope(grant, scope);
  }

  fingerprint(resource: string): Promise<string> {
    return this.deps.store.fingerprint(resource);
  }

  isUsable(key: Key): Promise<boolean> {
    return this.deps.store.isUsable(key);
  }

  /**
   * Revokes, best effort, a token that a refresh returned after its row was
   * deleted or replaced. The token is never stored and no failure is reported.
   */
  private async revokeDiscarded(
    secret: McpGrantSecret,
    client: (grant: McpGrantSecret) => Promise<RevocationClient>,
  ): Promise<void> {
    if (secret.refreshToken === undefined) return;

    try {
      const send = this.deps.fetches.fetchFor(secret);

      const metadata = await discoverAuthorizationServerMetadata(
        secret.issuer,
        {
          fetchFn: oauthFetchLike(send, 'return'),
          skipIssuerValidation: true,
        },
      );

      if (metadata === undefined) return;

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
}
