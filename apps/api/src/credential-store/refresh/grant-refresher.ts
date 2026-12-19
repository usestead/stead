import { Logger } from '@nestjs/common';
import { setTimeout as delay } from 'node:timers/promises';

import { storedCredentials } from '../../db/schema';
import { sealPayload } from '../storage/credential-cipher';
import type { StoredSecret } from '../storage/credential-cipher';
import type { CredentialKeyRing } from '../credential-keys';
import {
  CredentialRefreshUnavailableError,
  CredentialStoreError,
  CredentialUnusableError,
} from '../credential-refresh-options';
import type { CredentialRefreshOptions } from '../credential-refresh-options';
import type { StoredCredentialRepository } from '../storage/stored-credential.repository';
import { laneOf } from '../storage/credential-lane';

type Row = typeof storedCredentials.$inferSelect;

type OpenedCurrent<S> = {
  /** `null`: the token does not expire by the clock, so only a rejection replaces it. */
  readonly expiresAt: Date | null;
  readonly secrets: S;
};

/** A stored secret that carries the access token a rejection names. */
type RefreshableSecret = StoredSecret & { readonly accessToken: string };

/**
 * What one exchange of a stored refresh token returned. The adapter has
 * already protected every received secret and parsed the answer, so a
 * `refreshed` outcome is ready to seal. `unknown` and `permanent` end in
 * `needs_login`; only `not_sent` may be tried again.
 */
export type GrantExchange<S> =
  | {
      readonly outcome: 'refreshed';
      readonly secret: S;
      readonly expiresAt: Date | null;
      readonly accountLabel: string | null;
    }
  | { readonly outcome: 'permanent'; readonly reason: string }
  | { readonly outcome: 'not_sent' }
  | { readonly outcome: 'unknown' };

/** The statements of the lease, the exchange marker and the conditional writes. */
export type RefreshRepository = Pick<
  StoredCredentialRepository,
  | 'findById'
  | 'replacePayload'
  | 'markNeedsLogin'
  | 'takeRefreshLease'
  | 'renewRefreshLease'
  | 'markExchangeStarted'
  | 'clearExchangeStart'
  | 'releaseRefreshLease'
  | 'markAbandonedExchangeNeedsLogin'
>;

type Dependencies<S extends RefreshableSecret, R> = {
  readonly repository: RefreshRepository;
  readonly options: CredentialRefreshOptions;
  readonly ring: CredentialKeyRing;
  readonly owner: string;
  readonly openCurrent: (name: string, row: Row) => OpenedCurrent<S>;
  /** Sends one refresh request for the stored secret. */
  readonly exchange: (secrets: S) => Promise<GrantExchange<S>>;
  /** The result for a row and the secret it holds. */
  readonly result: (row: Row, secret: S) => R;
  /**
   * A refresh answer that no row could take: its secrets are not stored. Not
   * awaited. `held` are the secrets a stored row may still hold: the one the
   * exchange sent, and the newer row's when it could be read. A token of the
   * answer that one of them carries is still in use.
   */
  readonly discard?: (
    answer: S,
    held: ReadonlyArray<S>,
  ) => void | Promise<void>;
};

type NotSent = Extract<GrantExchange<never>, { readonly outcome: 'not_sent' }>;

type ExchangeResult<R> = RefreshOutcome<R> | NotSent | null;

type RefreshSingleFlightInput<S> = {
  readonly name: string;
  readonly row: Row;
  readonly secrets: S;
  readonly rejectedValue?: string;
  readonly versionHops?: number;
};

type RefreshOutcome<R> = {
  readonly credential: R;
  /** Set when the stored token was used as it stood, with no exchange. */
  readonly storedAccessToken?: string;
};

function isNotSent<R>(result: ExchangeResult<R>): result is NotSent {
  return (
    result !== null && 'outcome' in result && result.outcome === 'not_sent'
  );
}

/**
 * Refreshes one stored grant under the lease, the exchange marker, and the
 * version-conditional write. The exchange itself is injected: Codex and MCP
 * grants share every rule except how a refresh request is sent.
 */
export class GrantRefresher<S extends RefreshableSecret, R> {
  private readonly flights = new Map<string, Promise<RefreshOutcome<R>>>();
  private readonly logger = new Logger(GrantRefresher.name);

  constructor(private readonly deps: Dependencies<S, R>) {}

  refreshSingleFlight(input: RefreshSingleFlightInput<S>): Promise<R> {
    return this.refreshFlight(input).then((outcome) => {
      // Only a stored fallback is stale; an exchange may legitimately reuse the token.
      if (
        input.rejectedValue !== undefined &&
        outcome.storedAccessToken === input.rejectedValue
      )
        throw new CredentialRefreshUnavailableError();

      return outcome.credential;
    });
  }

  private refreshFlight({
    name,
    row,
    secrets,
    versionHops = 0,
  }: RefreshSingleFlightInput<S>): Promise<RefreshOutcome<R>> {
    const key = `${row.id}:${row.version}`;
    const existing = this.flights.get(key);

    if (existing) return existing;

    const flight = this.refresh(name, row, secrets, versionHops);
    this.flights.set(key, flight);
    void flight
      .finally(() => {
        if (this.flights.get(key) === flight) this.flights.delete(key);
      })
      .catch(() => undefined);

    return flight;
  }

  private async refresh(
    name: string,
    row: Row,
    secrets: S,
    versionHops = 0,
  ): Promise<RefreshOutcome<R>> {
    const startedAt = Date.now();
    let current: Row;

    while (Date.now() - startedAt < this.deps.options.waitMs) {
      if (await this.takeLease(row)) {
        const refreshed = await this.exchange(name, row, secrets);

        if (isNotSent(refreshed))
          return this.fallbackAfterWait(name, row, versionHops);

        if (refreshed) return refreshed;
      }

      current = await this.findById(name, row);
      const newer = await this.newerRow(name, row, current, versionHops);

      if (newer) return newer;

      if (await this.markAbandoned(row, current))
        throw new CredentialUnusableError(name, 'needs_login');
      await delay(this.deps.options.pollMs);
    }

    return this.fallbackAfterWait(name, row, versionHops);
  }

  private async fallbackAfterWait(
    name: string,
    row: Row,
    versionHops: number,
  ): Promise<RefreshOutcome<R>> {
    const current = await this.findById(name, row);
    const newer = await this.newerRow(name, row, current, versionHops);

    if (newer) return newer;

    if (current.expiresAt && current.expiresAt.getTime() > Date.now())
      return this.unchanged(
        current,
        this.deps.openCurrent(name, current).secrets,
      );

    throw new CredentialRefreshUnavailableError();
  }

  /** Reads `row` again on the lane of its holder. */
  private async findById(name: string, row: Row): Promise<Row> {
    const current = await this.store(() =>
      this.deps.repository.findById(row.id, laneOf(row)),
    );

    if (!current) throw new CredentialUnusableError(name, 'not_stored');

    return current;
  }

  private async newerRow(
    name: string,
    oldRow: Row,
    current: Row,
    versionHops: number,
  ): Promise<RefreshOutcome<R> | null> {
    if (current.version <= oldRow.version) return null;

    if (versionHops >= 3) throw new CredentialRefreshUnavailableError();
    const opened = this.deps.openCurrent(name, current);

    if (
      opened.expiresAt === null ||
      opened.expiresAt.getTime() > Date.now() + this.deps.options.expiryMarginMs
    )
      return this.unchanged(current, opened.secrets);

    return this.refreshFlight({
      name,
      row: current,
      secrets: opened.secrets,
      versionHops: versionHops + 1,
    });
  }

  /** The stored secret of `row`, used as it stands. */
  private unchanged(row: Row, secrets: S): RefreshOutcome<R> {
    return {
      credential: this.deps.result(row, secrets),
      storedAccessToken: secrets.accessToken,
    };
  }

  private takeLease(row: Row): Promise<boolean> {
    return this.store(
      async () =>
        !!(await this.deps.repository.takeRefreshLease(
          { ...this.lease(row), leaseMs: this.deps.options.leaseMs },
          laneOf(row),
        )),
    );
  }

  private markAbandoned(row: Row, current: Row): Promise<boolean> {
    if (current.exchangeVersion !== row.version) return Promise.resolve(false);

    return this.store(
      async () =>
        (await this.deps.repository.markAbandonedExchangeNeedsLogin(
          {
            id: row.id,
            version: row.version,
            abandonedMs: this.deps.options.abandonedMs,
          },
          laneOf(row),
        )) !== undefined,
    );
  }

  private async exchange(
    name: string,
    row: Row,
    secrets: S,
  ): Promise<ExchangeResult<R>> {
    const renew = setInterval(() => {
      void this.renew(row).catch(() => undefined);
    }, this.deps.options.renewMs);

    try {
      return await this.exchangeWithRetries(name, row, secrets);
    } finally {
      clearInterval(renew);
    }
  }

  private renew(row: Row): Promise<void> {
    return this.store(async () => {
      await this.deps.repository.renewRefreshLease(
        { ...this.lease(row), leaseMs: this.deps.options.leaseMs },
        laneOf(row),
      );
    });
  }

  private async exchangeWithRetries(
    name: string,
    row: Row,
    secrets: S,
  ): Promise<ExchangeResult<R>> {
    for (
      let attempt = 0;
      attempt < 1 + this.deps.options.preSendRetries;
      attempt += 1
    ) {
      if (!(await this.markStarted(row))) return this.readCurrent(name, row);
      const outcome = await this.deps.exchange(secrets);

      if (outcome.outcome === 'not_sent') {
        this.logger.log(`Credential ${name} refresh ${outcome.outcome}`);
        await this.clearStarted(row);
        continue;
      }

      this.logger.log(
        `Credential ${name} refresh ${outcome.outcome}${outcome.outcome === 'permanent' ? ` (${outcome.reason})` : ''}`,
      );

      if (outcome.outcome === 'refreshed')
        return this.saveReplacement(name, row, secrets, outcome);

      return this.markNeedsLogin(name, row);
    }

    await this.release(row);

    return { outcome: 'not_sent' };
  }

  private markStarted(row: Row): Promise<boolean> {
    return this.store(() =>
      this.deps.repository.markExchangeStarted(this.lease(row), laneOf(row)),
    );
  }

  private clearStarted(row: Row): Promise<void> {
    return this.store(async () => {
      await this.deps.repository.clearExchangeStart(
        this.lease(row),
        laneOf(row),
      );
    });
  }

  private release(row: Row): Promise<void> {
    return this.store(async () => {
      await this.deps.repository.releaseRefreshLease(
        this.lease(row),
        laneOf(row),
      );
    });
  }

  private async readCurrent(
    name: string,
    row: Row,
  ): Promise<RefreshOutcome<R> | null> {
    return this.newerRow(name, row, await this.findById(name, row), 0);
  }

  private async markNeedsLogin(
    name: string,
    row: Row,
  ): Promise<RefreshOutcome<R> | null> {
    const changed = await this.store(() =>
      this.deps.repository.markNeedsLogin(
        { id: row.id, expectedVersion: row.version },
        laneOf(row),
      ),
    );

    if (changed) throw new CredentialUnusableError(name, 'needs_login');

    return this.newerRow(name, row, await this.findById(name, row), 0);
  }

  private async saveReplacement(
    name: string,
    row: Row,
    sent: S,
    replacement: Extract<GrantExchange<S>, { readonly outcome: 'refreshed' }>,
  ): Promise<RefreshOutcome<R> | null> {
    this.logger.log(`Credential ${name} refresh refreshed`);

    if (!this.deps.ring.primary) return this.markNeedsLogin(name, row);

    const sealed = sealPayload(this.deps.ring, row, replacement.secret);
    const deadline = Date.now() + this.deps.options.writeRetryMs;

    while (true) {
      try {
        const saved = await this.deps.repository.replacePayload(
          {
            id: row.id,
            expectedVersion: row.version,
            ...sealed,
            expiresAt: replacement.expiresAt,
            accountLabel: replacement.accountLabel,
          },
          laneOf(row),
        );

        if (!saved) return this.afterNoRowMatched(name, row, sent, replacement);

        return {
          credential: this.deps.result(saved, replacement.secret),
        };
      } catch {
        if (Date.now() >= deadline) {
          return this.failWrite(name, row, sent, replacement);
        }

        await delay(Math.min(100, Math.max(1, deadline - Date.now())));
      }
    }
  }

  /** The write matched no row at the version: a peer or a disconnect moved it, or this write committed unacknowledged. */
  private async afterNoRowMatched(
    name: string,
    row: Row,
    sent: S,
    replacement: Extract<GrantExchange<S>, { readonly outcome: 'refreshed' }>,
  ): Promise<RefreshOutcome<R> | null> {
    const newer = await this.newerSecret(name, row).catch((error: unknown) => {
      // The token is not available after this throw: clean it up now.
      if (error instanceof CredentialStoreError)
        this.discard(replacement, sent);

      throw error;
    });

    const took = this.took(replacement, newer);

    if (took) return took;

    this.discard(replacement, sent, newer);

    return this.readCurrent(name, row);
  }

  /** The usable row newer than `row`, opened; `undefined` when there is none. */
  private async newerSecret(
    name: string,
    row: Row,
  ): Promise<{ readonly row: Row; readonly secrets: S } | undefined> {
    const current = await this.store(() =>
      this.deps.repository.findById(row.id, laneOf(row)),
    );

    if (current === undefined || current.version <= row.version) {
      return undefined;
    }

    try {
      return {
        row: current,
        secrets: this.deps.openCurrent(name, current).secrets,
      };
    } catch (error) {
      if (error instanceof CredentialUnusableError) return undefined;

      throw error;
    }
  }

  /**
   * A write whose acknowledgment was lost may have committed. Only a newer
   * row that holds this very answer took it: discarding it then would revoke
   * the token the row stores.
   */
  private took(
    replacement: Extract<GrantExchange<S>, { readonly outcome: 'refreshed' }>,
    newer: { readonly row: Row; readonly secrets: S } | undefined,
  ): RefreshOutcome<R> | undefined {
    return newer?.secrets.accessToken === replacement.secret.accessToken
      ? { credential: this.deps.result(newer.row, newer.secrets) }
      : undefined;
  }

  /** Hands the answer to cleanup with the secrets that stored rows may still hold. */
  private discard(
    replacement: Extract<GrantExchange<S>, { readonly outcome: 'refreshed' }>,
    sent: S,
    newer?: { readonly secrets: S },
  ): void {
    void this.deps.discard?.(
      replacement.secret,
      newer ? [sent, newer.secrets] : [sent],
    );
  }

  /**
   * Database errors outlasted the write retries. The answer is kept only when
   * a row is shown to hold it. Otherwise it goes to cleanup, including when
   * the check cannot read the row: a token that no row can be shown to hold
   * must not stay live at the provider.
   */
  private async failWrite(
    name: string,
    row: Row,
    sent: S,
    replacement: Extract<GrantExchange<S>, { readonly outcome: 'refreshed' }>,
  ): Promise<RefreshOutcome<R>> {
    const stored = await this.newerSecret(name, row).catch(() => undefined);
    const took = this.took(replacement, stored);

    if (took) return took;

    this.discard(replacement, sent, stored);

    const newer = await this.markNeedsLogin(name, row);

    if (newer) return newer;

    throw new CredentialUnusableError(name, 'needs_login');
  }

  private lease(row: Row) {
    return { id: row.id, version: row.version, owner: this.deps.owner };
  }

  private async store<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      throw new CredentialStoreError(error);
    }
  }
}
