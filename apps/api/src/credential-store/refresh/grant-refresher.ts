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

type Row = typeof storedCredentials.$inferSelect;

type OpenedCurrent<S, R> = {
  /** `null`: the token does not expire by the clock, so only a rejection replaces it. */
  readonly expiresAt: Date | null;
  readonly secrets: S;
  readonly result: R;
};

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

type Dependencies<S extends StoredSecret, R> = {
  readonly repository: RefreshRepository;
  readonly options: CredentialRefreshOptions;
  readonly ring: CredentialKeyRing;
  readonly owner: string;
  readonly openCurrent: (name: string, row: Row) => OpenedCurrent<S, R>;
  /** Sends one refresh request for the stored secret. */
  readonly exchange: (row: Row, secrets: S) => Promise<GrantExchange<S>>;
  readonly result: (saved: Row, secret: S) => R;
  /** The access token of a result, for the check that a rejected one was replaced. */
  readonly accessTokenOf: (result: R) => string | undefined;
  /** A refresh answer that no row could take: its secrets are not stored. Not awaited. */
  readonly discard?: (row: Row, secret: S) => void | Promise<void>;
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
  readonly exchanged: boolean;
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
export class GrantRefresher<S extends StoredSecret, R> {
  private readonly flights = new Map<string, Promise<RefreshOutcome<R>>>();
  private readonly logger = new Logger(GrantRefresher.name);

  constructor(private readonly deps: Dependencies<S, R>) {}

  refreshSingleFlight(input: RefreshSingleFlightInput<S>): Promise<R> {
    return this.refreshFlight(input).then((outcome) => {
      // Only a stored fallback is stale; an exchange may legitimately reuse the token.
      if (
        !outcome.exchanged &&
        input.rejectedValue !== undefined &&
        this.deps.accessTokenOf(outcome.credential) === input.rejectedValue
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

      current = await this.findById(name, row.id);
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
    const current = await this.findById(name, row.id);
    const newer = await this.newerRow(name, row, current, versionHops);

    if (newer) return newer;

    if (current.expiresAt && current.expiresAt.getTime() > Date.now())
      return {
        credential: this.deps.openCurrent(name, current).result,
        exchanged: false,
      };
    throw new CredentialRefreshUnavailableError();
  }

  private async findById(name: string, id: string): Promise<Row> {
    const current = await this.store(() => this.deps.repository.findById(id));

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
      return { credential: opened.result, exchanged: false };

    return this.refreshFlight({
      name,
      row: current,
      secrets: opened.secrets,
      versionHops: versionHops + 1,
    });
  }

  private takeLease(row: Row): Promise<boolean> {
    return this.store(
      async () =>
        !!(await this.deps.repository.takeRefreshLease({
          ...this.lease(row),
          leaseMs: this.deps.options.leaseMs,
        })),
    );
  }

  private markAbandoned(row: Row, current: Row): Promise<boolean> {
    if (current.exchangeVersion !== row.version) return Promise.resolve(false);

    return this.store(
      async () =>
        (await this.deps.repository.markAbandonedExchangeNeedsLogin({
          id: row.id,
          version: row.version,
          abandonedMs: this.deps.options.abandonedMs,
        })) !== undefined,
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
      await this.deps.repository.renewRefreshLease({
        ...this.lease(row),
        leaseMs: this.deps.options.leaseMs,
      });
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
      const outcome = await this.deps.exchange(row, secrets);

      if (outcome.outcome === 'not_sent') {
        this.logger.log(`Credential ${name} refresh ${outcome.outcome}`);
        await this.clearStarted(row);
        continue;
      }

      this.logger.log(
        `Credential ${name} refresh ${outcome.outcome}${outcome.outcome === 'permanent' ? ` (${outcome.reason})` : ''}`,
      );

      if (outcome.outcome === 'refreshed')
        return this.saveReplacement(name, row, outcome);

      return this.markNeedsLogin(name, row);
    }

    await this.release(row);

    return { outcome: 'not_sent' };
  }

  private markStarted(row: Row): Promise<boolean> {
    return this.store(() =>
      this.deps.repository.markExchangeStarted(this.lease(row)),
    );
  }

  private clearStarted(row: Row): Promise<void> {
    return this.store(async () => {
      await this.deps.repository.clearExchangeStart(this.lease(row));
    });
  }

  private release(row: Row): Promise<void> {
    return this.store(async () => {
      await this.deps.repository.releaseRefreshLease(this.lease(row));
    });
  }

  private async readCurrent(
    name: string,
    row: Row,
  ): Promise<RefreshOutcome<R> | null> {
    return this.newerRow(name, row, await this.findById(name, row.id), 0);
  }

  private async markNeedsLogin(
    name: string,
    row: Row,
  ): Promise<RefreshOutcome<R> | null> {
    const changed = await this.store(() =>
      this.deps.repository.markNeedsLogin({
        id: row.id,
        expectedVersion: row.version,
      }),
    );

    if (changed) throw new CredentialUnusableError(name, 'needs_login');

    return this.newerRow(name, row, await this.findById(name, row.id), 0);
  }

  private async saveReplacement(
    name: string,
    row: Row,
    replacement: Extract<GrantExchange<S>, { readonly outcome: 'refreshed' }>,
  ): Promise<RefreshOutcome<R> | null> {
    this.logger.log(`Credential ${name} refresh refreshed`);

    if (!this.deps.ring.primary) return this.markNeedsLogin(name, row);

    const sealed = sealPayload(this.deps.ring, row, replacement.secret);
    const deadline = Date.now() + this.deps.options.writeRetryMs;

    while (true) {
      try {
        const saved = await this.deps.repository.replacePayload({
          id: row.id,
          expectedVersion: row.version,
          ...sealed,
          expiresAt: replacement.expiresAt,
          accountLabel: replacement.accountLabel,
        });

        if (!saved) {
          void this.deps.discard?.(row, replacement.secret);

          return this.readCurrent(name, row);
        }

        return {
          credential: this.deps.result(saved, replacement.secret),
          exchanged: true,
        };
      } catch {
        if (Date.now() >= deadline) return this.failWrite(name, row);
        await delay(Math.min(100, Math.max(1, deadline - Date.now())));
      }
    }
  }

  private async failWrite(name: string, row: Row): Promise<RefreshOutcome<R>> {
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
