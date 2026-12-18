import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';

import type { CredentialKeyRing } from './credential-keys';
import {
  CredentialUnusableError,
  type CredentialRefreshOptions,
} from './credential-refresh-options';
import {
  GrantRefresher,
  type GrantExchange,
  type RefreshRepository,
} from './refresh/grant-refresher';
import { canonicalGrantKey, canonicalResourceKey } from './mcp-grant-key';
import {
  CredentialDecryptError,
  openMcpGrant,
  sealPayload,
  type McpGrantSecret,
} from './storage/credential-cipher';
import type {
  StoredCredentialRepository,
  StoredCredentialRow,
} from './storage/stored-credential.repository';

/** The name that a failure of a stored grant carries: never a URL or a server id. */
const GRANT_NAME = 'mcp grant';

export type McpAccessGrant = {
  readonly id: string;
  /** The row version this token was read at: a conditional write names it. */
  readonly version: number;
  readonly generation: number;
  readonly accessToken: string;
};

/** How one refresh reaches the token endpoint. The store owns the lease; the caller owns the request. */
export type McpRefreshHooks = {
  readonly exchange: (
    secret: McpGrantSecret,
  ) => Promise<GrantExchange<McpGrantSecret>>;
  /** A refresh answer that no row could take: revoke it, best effort. Not awaited. */
  readonly discard: (secret: McpGrantSecret) => void | Promise<void>;
};

export type McpGrantStoreRepository = RefreshRepository &
  Pick<
    StoredCredentialRepository,
    | 'findInstallationGrant'
    | 'listInstallationGrants'
    | 'replacePayloadWhenIdle'
  >;

export type McpGrantStoreDeps = {
  readonly repository: McpGrantStoreRepository;
  readonly ring: CredentialKeyRing;
  readonly options: CredentialRefreshOptions;
  /** Adds a token to the protected values before it is used. */
  readonly protect: (value: string) => void;
  readonly now?: () => number;
};

type Key = { readonly resource: string; readonly issuer: string };

/**
 * The installation grants of OAuth MCP servers, as a connection reads them:
 * the token of a grant on each request, its refresh under the shared lease,
 * and the conditional writes that record lost access. No token is cached.
 */
export class McpGrantStore {
  private readonly now: () => number;
  private readonly refresher: GrantRefresher<McpGrantSecret, McpAccessGrant>;
  /** The hooks of the caller that started a refresh, by grant row. */
  private readonly hooks = new Map<string, McpRefreshHooks>();

  constructor(private readonly deps: McpGrantStoreDeps) {
    this.now = deps.now ?? Date.now;

    this.refresher = new GrantRefresher({
      repository: deps.repository,
      options: deps.options,
      ring: deps.ring,
      owner: `${hostname()}:${process.pid}:${randomUUID()}`,
      openCurrent: (_name, row) => {
        const secrets = this.open(row);

        return {
          expiresAt: row.expiresAt,
          secrets,
          result: this.grantOf(row, secrets),
        };
      },
      exchange: (row, secret) => this.hooksFor(row.id).exchange(secret),
      result: (saved, secret) => this.grantOf(saved, secret),
      accessTokenOf: (grant) => grant.accessToken,
      discard: (row, secret) => this.hooksFor(row.id).discard(secret),
    });
  }

  /** The token to send now, refreshed first when it expires within the margin. */
  async current(key: Key, hooks: McpRefreshHooks): Promise<McpAccessGrant> {
    const row = await this.find(key);
    const secret = this.open(row);

    if (!this.isExpiring(row)) return this.grantOf(row, secret);

    return this.refresh(row, secret, hooks);
  }

  /**
   * The answer to one rejection: the newer stored token when a peer wrote one,
   * else one refresh. A grant that cannot refresh has lost access.
   */
  async recover(
    key: Key,
    rejected: string,
    hooks: McpRefreshHooks,
  ): Promise<McpAccessGrant> {
    const row = await this.find(key);
    const secret = this.open(row);

    if (secret.accessToken !== rejected) return this.grantOf(row, secret);

    return this.refresh(row, secret, hooks, rejected);
  }

  /** Gives the version that a request carried the state `needs_login`; a newer version stays. */
  async markNeedsLogin(grant: McpAccessGrant): Promise<void> {
    await this.deps.repository.markNeedsLogin({
      id: grant.id,
      expectedVersion: grant.version,
    });
  }

  /**
   * Records the scope of an `insufficient_scope` challenge in the payload of
   * the version that was rejected. The grant stays active and keeps its
   * generation, so the write does not read as a new login. While a peer
   * holds a refresh lease or has an exchange in flight the write is skipped:
   * it would bump the version under that exchange and burn its refresh token.
   */
  async recordChallengeScope(
    grant: McpAccessGrant,
    scope: string,
  ): Promise<void> {
    const row = await this.deps.repository.findById(grant.id);

    if (row?.version !== grant.version) return;
    const secret = this.open(row);

    await this.deps.repository.replacePayloadWhenIdle({
      id: row.id,
      expectedVersion: row.version,
      ...sealPayload(this.deps.ring, row, { ...secret, challengeScope: scope }),
    });
  }

  /**
   * The row ids and generations of every installation grant of one resource,
   * whatever the issuer. A login changes it; a refresh and a `needs_login`
   * write do not.
   */
  async fingerprint(resource: string): Promise<string> {
    const canonical = canonicalResourceKey(resource);
    const rows = await this.deps.repository.listInstallationGrants();

    return rows
      .filter((row) => row.resource === canonical)
      .map((row) => `${row.id}:${row.grantGeneration ?? 0}`)
      .toSorted()
      .join(',');
  }

  /** The grant exists and is not waiting for a login. */
  async isUsable(key: Key): Promise<boolean> {
    const row = await this.deps.repository.findInstallationGrant(
      canonicalGrantKey(key),
    );

    if (row === undefined) return false;

    try {
      this.open(row);

      return true;
    } catch (error) {
      if (error instanceof CredentialUnusableError) return false;

      throw error;
    }
  }

  private hooksFor(rowId: string): McpRefreshHooks {
    const hooks = this.hooks.get(rowId);

    if (hooks === undefined) throw new Error('no hooks for this refresh');

    return hooks;
  }

  private async find(key: Key): Promise<StoredCredentialRow> {
    const row = await this.deps.repository.findInstallationGrant(
      canonicalGrantKey(key),
    );

    if (row === undefined)
      throw new CredentialUnusableError(GRANT_NAME, 'not_stored');

    return row;
  }

  private open(row: StoredCredentialRow): McpGrantSecret {
    if (row.status === 'needs_login') {
      throw new CredentialUnusableError(GRANT_NAME, 'needs_login');
    }

    try {
      const secret = openMcpGrant(this.deps.ring, row, row);
      this.deps.protect(secret.accessToken);

      if (secret.refreshToken !== undefined) {
        this.deps.protect(secret.refreshToken);
      }

      return secret;
    } catch (error) {
      if (error instanceof CredentialDecryptError) {
        throw new CredentialUnusableError(GRANT_NAME, 'undecryptable');
      }

      throw error;
    }
  }

  private grantOf(
    row: StoredCredentialRow,
    secret: McpGrantSecret,
  ): McpAccessGrant {
    return {
      id: row.id,
      version: row.version,
      generation: row.grantGeneration ?? 0,
      accessToken: secret.accessToken,
    };
  }

  private isExpiring(row: StoredCredentialRow): boolean {
    return (
      row.expiresAt !== null &&
      row.expiresAt.getTime() <= this.now() + this.deps.options.expiryMarginMs
    );
  }

  private async refresh(
    row: StoredCredentialRow,
    secret: McpGrantSecret,
    hooks: McpRefreshHooks,
    rejectedValue?: string,
  ): Promise<McpAccessGrant> {
    if (secret.refreshToken === undefined) {
      return this.withoutRefreshToken(row, secret, rejectedValue);
    }

    const owns = !this.hooks.has(row.id);

    if (owns) this.hooks.set(row.id, hooks);

    try {
      return await this.refresher.refreshSingleFlight({
        name: GRANT_NAME,
        row,
        secrets: secret,
        ...(rejectedValue !== undefined && { rejectedValue }),
      });
    } finally {
      if (owns) this.hooks.delete(row.id);
    }
  }

  /** A grant with no refresh token serves until it expires or a server rejects it. */
  private async withoutRefreshToken(
    row: StoredCredentialRow,
    secret: McpGrantSecret,
    rejectedValue: string | undefined,
  ): Promise<McpAccessGrant> {
    const stillValid =
      rejectedValue === undefined &&
      row.expiresAt !== null &&
      row.expiresAt.getTime() > this.now();

    if (stillValid) return this.grantOf(row, secret);

    await this.deps.repository.markNeedsLogin({
      id: row.id,
      expectedVersion: row.version,
    });

    throw new CredentialUnusableError(GRANT_NAME, 'needs_login');
  }
}
