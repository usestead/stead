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
import {
  canonicalGrantKey,
  canonicalResourceKey,
} from './storage/mcp-grant-key';
import { laneOf } from './storage/credential-lane';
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

/** RFC 6749 section 3.3: space-delimited tokens of printable ASCII except `"` and `\`. */
const SCOPE_SYNTAX =
  /^[\x21\x23-\x5B\x5D-\x7E]+(?: [\x21\x23-\x5B\x5D-\x7E]+)*$/u;

const SCOPE_LIMIT = 1024;

/** The row id and grant generation of one grant, as one read found it. */
export type McpGrantSnapshot = {
  readonly id: string;
  readonly generation: number;
};

export type McpAccessGrant = {
  readonly id: string;
  /** The holder of the grant: `null` for the installation. Its writes run on that holder's lane. */
  readonly ownerUserId: string | null;
  /** The row version this token was read at: a conditional write names it. */
  readonly version: number;
  readonly generation: number;
  readonly accessToken: string;
  /** The grant holds a refresh token. */
  readonly refreshable: boolean;
};

export type McpGrantStoreRepository = RefreshRepository &
  Pick<
    StoredCredentialRepository,
    | 'findInstallationGrant'
    | 'listInstallationGrants'
    | 'findOwnerGrant'
    | 'listOwnerGrants'
    | 'replacePayloadWhenIdle'
  >;

export type McpGrantStoreDeps = {
  readonly repository: McpGrantStoreRepository;
  readonly ring: CredentialKeyRing;
  readonly options: CredentialRefreshOptions;
  /**
   * The owner whose grants this store reads, on that owner's lane. Absent:
   * the installation grants. A store never reads the grants of another holder.
   */
  readonly holder?: string;
  /** Adds a token to the protected values before it is used. */
  readonly protect: (value: string) => void;
  /** Sends one refresh request. The store owns the lease; the caller owns the request. */
  readonly exchange: (
    secret: McpGrantSecret,
  ) => Promise<GrantExchange<McpGrantSecret>>;
  /**
   * A refresh answer that no row could take: revoke it, best effort. Not
   * awaited. `held` are the secrets a stored row may still hold.
   */
  readonly discard: (
    answer: McpGrantSecret,
    held: ReadonlyArray<McpGrantSecret>,
  ) => void | Promise<void>;
  readonly now?: () => number;
};

type Key = { readonly resource: string; readonly issuer: string };

/** The row ids and generations of the grants of one resource. */
function fingerprintOf(rows: ReadonlyArray<StoredCredentialRow>): string {
  return fingerprintOfGrants(rows.map(snapshotOf));
}

function fingerprintOfGrants(grants: ReadonlyArray<McpGrantSnapshot>): string {
  return grants
    .map((grant) => `${grant.id}:${grant.generation}`)
    .toSorted()
    .join(',');
}

function snapshotOf(row: StoredCredentialRow): McpGrantSnapshot {
  return { id: row.id, generation: row.grantGeneration ?? 0 };
}

/**
 * The installation grants of OAuth MCP servers, as a connection reads them:
 * the token of a grant on each request, its refresh under the shared lease,
 * and the conditional writes that record lost access. No token is cached.
 */
export class McpGrantStore {
  private readonly now: () => number;
  private readonly refresher: GrantRefresher<McpGrantSecret, McpAccessGrant>;

  constructor(private readonly deps: McpGrantStoreDeps) {
    this.now = deps.now ?? Date.now;

    this.refresher = new GrantRefresher({
      repository: deps.repository,
      options: deps.options,
      ring: deps.ring,
      owner: `${hostname()}:${process.pid}:${randomUUID()}`,
      openCurrent: (_name, row) => ({
        expiresAt: row.expiresAt,
        secrets: this.open(row),
      }),
      exchange: deps.exchange,
      result: (saved, secret) => this.grantOf(saved, secret),
      discard: deps.discard,
    });
  }

  /** The token to send now, refreshed first when it expires within the margin. */
  async current(key: Key): Promise<McpAccessGrant> {
    const row = await this.find(key);

    return this.reportingRow(row, async () => {
      const secret = this.open(row);

      if (!this.isExpiring(row)) return this.grantOf(row, secret);

      return this.refresh(row, secret);
    });
  }

  /**
   * The answer to one rejection: the newer stored token when a peer wrote one,
   * else one refresh. A grant that cannot refresh has lost access.
   */
  async recover(key: Key, rejected: string): Promise<McpAccessGrant> {
    const row = await this.find(key);

    return this.reportingRow(row, async () => {
      const secret = this.open(row);

      if (secret.accessToken !== rejected) return this.grantOf(row, secret);

      return this.refresh(row, secret, rejected);
    });
  }

  /**
   * The fingerprint of the resource of `key` now, with the row of `key` as a
   * failed request found it: `seen`, or no row when it found none. A login
   * after that request changes the row, so the fingerprint then differs.
   */
  async fingerprintAsSeen(
    key: Key,
    seen: McpGrantSnapshot | undefined,
  ): Promise<string> {
    const canonical = canonicalGrantKey(key);

    const others = (await this.listRows()).filter(
      (row) =>
        row.resource === canonical.resource && row.issuer !== canonical.issuer,
    );

    return fingerprintOfGrants([
      ...others.map(snapshotOf),
      ...(seen === undefined ? [] : [seen]),
    ]);
  }

  /** An unusable grant names the row this read found. */
  private async reportingRow(
    row: StoredCredentialRow,
    work: () => Promise<McpAccessGrant>,
  ): Promise<McpAccessGrant> {
    try {
      return await work();
    } catch (error) {
      if (
        error instanceof CredentialUnusableError &&
        error.grant === undefined
      ) {
        throw new CredentialUnusableError(
          error.credentialName,
          error.reason,
          snapshotOf(row),
        );
      }

      throw error;
    }
  }

  /** Gives the version that a request carried the state `needs_login`; a newer version stays. */
  async markNeedsLogin(grant: McpAccessGrant): Promise<void> {
    await this.deps.repository.markNeedsLogin(
      { id: grant.id, expectedVersion: grant.version },
      laneOf(grant),
    );
  }

  /**
   * Records the scope of an `insufficient_scope` challenge in the payload of
   * the version that was rejected. The grant stays active and keeps its
   * generation, so the write does not read as a new login. While a peer
   * holds a refresh lease or has an exchange in flight the write is skipped:
   * it would bump the version under that exchange and burn its refresh token.
   * A scope that breaks the syntax or the size limit is ignored.
   *
   * `false` when a valid scope was not written: the version moved on, or a
   * peer holds it. The caller then does not mark the server `auth` for that
   * challenge, so a later request meets the challenge again and records it.
   */
  async recordChallengeScope(
    grant: McpAccessGrant,
    scope: string | undefined,
  ): Promise<boolean> {
    if (
      scope === undefined ||
      scope.length > SCOPE_LIMIT ||
      !SCOPE_SYNTAX.test(scope)
    )
      return true;

    const row = await this.deps.repository.findById(grant.id, laneOf(grant));

    if (row?.version !== grant.version) return false;
    const secret = this.open(row);

    const written = await this.deps.repository.replacePayloadWhenIdle(
      {
        id: row.id,
        expectedVersion: row.version,
        ...sealPayload(this.deps.ring, row, {
          ...secret,
          challengeScope: scope,
        }),
      },
      laneOf(row),
    );

    return written !== undefined;
  }

  /**
   * The row ids and generations of every installation grant of one resource,
   * whatever the issuer. A login changes it; a refresh and a `needs_login`
   * write do not.
   */
  async fingerprint(resource: string): Promise<string> {
    const canonical = canonicalResourceKey(resource);
    const rows = await this.listRows();

    return fingerprintOf(rows.filter((row) => row.resource === canonical));
  }

  /**
   * Whether the grant of `key` is usable, and the fingerprint of its
   * resource, from one read: a login that lands after it is a change of
   * that fingerprint, and one that lands before it is the grant it reports.
   */
  async opening(
    key: Key,
  ): Promise<{ readonly usable: boolean; readonly fingerprint: string }> {
    const canonical = canonicalGrantKey(key);

    const rows = (await this.listRows()).filter(
      (row) => row.resource === canonical.resource,
    );

    const row = rows.find((candidate) => candidate.issuer === canonical.issuer);

    return {
      usable: row !== undefined && this.opens(row),
      fingerprint: fingerprintOf(rows),
    };
  }

  /** The row holds a grant this process can use: active and decryptable. */
  private opens(row: StoredCredentialRow): boolean {
    try {
      this.open(row);

      return true;
    } catch (error) {
      if (error instanceof CredentialUnusableError) return false;

      throw error;
    }
  }

  private async find(key: Key): Promise<StoredCredentialRow> {
    const canonical = canonicalGrantKey(key);
    const holder = this.deps.holder;

    const row =
      holder === undefined
        ? await this.deps.repository.findInstallationGrant(canonical)
        : await this.deps.repository.findOwnerGrant(holder, canonical);

    if (row === undefined)
      throw new CredentialUnusableError(GRANT_NAME, 'not_stored');

    return row;
  }

  /** Every grant of this store's holder. */
  private listRows(): Promise<ReadonlyArray<StoredCredentialRow>> {
    const holder = this.deps.holder;

    return holder === undefined
      ? this.deps.repository.listInstallationGrants()
      : this.deps.repository.listOwnerGrants(holder);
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
      ownerUserId: row.ownerUserId,
      version: row.version,
      generation: row.grantGeneration ?? 0,
      accessToken: secret.accessToken,
      refreshable: secret.refreshToken !== undefined,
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
    rejectedValue?: string,
  ): Promise<McpAccessGrant> {
    if (secret.refreshToken === undefined) {
      return this.withoutRefreshToken(row, secret, rejectedValue);
    }

    return this.refresher.refreshSingleFlight({
      name: GRANT_NAME,
      row,
      secrets: secret,
      ...(rejectedValue !== undefined && { rejectedValue }),
    });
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

    await this.deps.repository.markNeedsLogin(
      { id: row.id, expectedVersion: row.version },
      laneOf(row),
    );

    // A write that matched no row leaves a newer row, which may hold a login.
    const newer = await this.newerToken(row, secret.accessToken);

    if (newer !== undefined) return newer;

    throw new CredentialUnusableError(GRANT_NAME, 'needs_login');
  }

  /** A grant that a concurrent write stored after `row`, unless it keeps the unusable token. */
  private async newerToken(
    row: StoredCredentialRow,
    unusable: string,
  ): Promise<McpAccessGrant | undefined> {
    const newer = await this.deps.repository.findById(row.id, laneOf(row));

    if (newer === undefined || newer.version <= row.version) return undefined;
    const secret = this.open(newer);

    return secret.accessToken === unusable
      ? undefined
      : this.grantOf(newer, secret);
  }
}
