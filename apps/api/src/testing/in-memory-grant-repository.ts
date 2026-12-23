import type {
  StoredCredentialRepository,
  StoredCredentialRow,
} from '../credential-store/storage/stored-credential.repository';

type Row = StoredCredentialRow;

type Repository = StoredCredentialRepository;

type Lease = { id: string; version: number; owner: string };

const CLEARED = {
  refreshOwner: null,
  refreshLeaseUntil: null,
  exchangeVersion: null,
  exchangeStartedAt: null,
} as const;

/**
 * The installation-grant statements of `StoredCredentialRepository` over a
 * map, with the same version, lease and exchange-marker conditions as its SQL.
 * `clock` stands in for `now()`.
 */
export class GrantRepositoryFake implements Pick<
  Repository,
  | 'findById'
  | 'findInstallationGrant'
  | 'listInstallationGrants'
  | 'findOwnerGrant'
  | 'listResourceGrants'
  | 'insertInstallationGrant'
  | 'replaceGrant'
  | 'replacePayload'
  | 'markNeedsLogin'
  | 'deleteById'
  | 'takeRefreshLease'
  | 'renewRefreshLease'
  | 'markExchangeStarted'
  | 'clearExchangeStart'
  | 'releaseRefreshLease'
  | 'markAbandonedExchangeNeedsLogin'
> {
  readonly rows = new Map<string, Row>();
  clock = Date.now();

  findById(id: string) {
    return Promise.resolve(this.rows.get(id));
  }

  findInstallationGrant(key: { resource: string; issuer: string }) {
    return this.findOwnerGrant(null, key);
  }

  listInstallationGrants() {
    return Promise.resolve(this.grantsOf(null));
  }

  /** The grant of one holder (`null`: the installation), as the owner lane would see it. */
  findOwnerGrant(
    holder: string | null,
    key: { resource: string; issuer: string },
  ) {
    return Promise.resolve(
      this.grantsOf(holder).find(
        (row) => row.resource === key.resource && row.issuer === key.issuer,
      ),
    );
  }

  listResourceGrants(holder: string | null, resource: string) {
    return Promise.resolve(
      this.grantsOf(holder).filter((row) => row.resource === resource),
    );
  }

  private grantsOf(holder: string | null): Array<Row> {
    return [...this.rows.values()].filter(
      (row) =>
        row.service === 'mcp' &&
        row.kind === 'oauth' &&
        row.ownerUserId === holder,
    );
  }

  insertInstallationGrant(
    input: Parameters<Repository['insertInstallationGrant']>[0],
  ) {
    const row = {
      id: input.id,
      ownerUserId: null,
      name: null,
      service: 'mcp',
      kind: 'oauth',
      resource: input.resource,
      issuer: input.issuer,
      grantGeneration: 1,
      keyId: input.keyId,
      payloadFormat: input.payloadFormat,
      payload: input.payload,
      expiresAt: input.expiresAt,
      accountLabel: null,
      status: 'active',
      version: 1,
      ...CLEARED,
      createdAt: new Date(this.clock),
      updatedAt: new Date(this.clock),
    } satisfies Row;

    this.rows.set(row.id, row);

    return Promise.resolve(row);
  }

  replaceGrant(input: Parameters<Repository['replaceGrant']>[0]) {
    const row = this.at(input.id, input.expectedVersion);

    return Promise.resolve(
      row &&
        this.bump(row, {
          keyId: input.keyId,
          payloadFormat: input.payloadFormat,
          payload: input.payload,
          expiresAt: input.expiresAt,
          status: 'active',
          grantGeneration: (row.grantGeneration ?? 0) + 1,
          ...CLEARED,
        }),
    );
  }

  /** The next replacements commit, then reject as a lost connection would. */
  lostAcknowledgments = 0;

  /** Every replacement commits, then waits for this before it answers. */
  heldAcknowledgment: Promise<void> | undefined;

  async replacePayload(input: Parameters<Repository['replacePayload']>[0]) {
    const row = this.at(input.id, input.expectedVersion);

    const saved =
      row &&
      this.bump(row, {
        keyId: input.keyId,
        payloadFormat: input.payloadFormat,
        payload: input.payload,
        expiresAt: input.expiresAt,
        accountLabel: input.accountLabel,
        status: 'active',
        ...CLEARED,
      });

    await this.heldAcknowledgment;

    if (this.lostAcknowledgments > 0) {
      this.lostAcknowledgments -= 1;

      throw new Error('connection lost');
    }

    return saved;
  }

  replacePayloadWhenIdle(
    input: Parameters<Repository['replacePayloadWhenIdle']>[0],
  ) {
    const row = this.at(input.id, input.expectedVersion);

    const idle =
      row?.exchangeVersion === null &&
      (row.refreshLeaseUntil === null ||
        row.refreshLeaseUntil.getTime() <= this.clock);

    return Promise.resolve(
      idle
        ? this.bump(row, {
            keyId: input.keyId,
            payloadFormat: input.payloadFormat,
            payload: input.payload,
          })
        : undefined,
    );
  }

  markNeedsLogin(input: { id: string; expectedVersion: number }) {
    const row = this.at(input.id, input.expectedVersion);

    return Promise.resolve(
      row && this.bump(row, { status: 'needs_login', ...CLEARED }),
    );
  }

  deleteById(input: { id: string; expectedVersion: number }) {
    return Promise.resolve(
      this.at(input.id, input.expectedVersion) !== undefined &&
        this.rows.delete(input.id),
    );
  }

  takeRefreshLease(input: Lease & { leaseMs: number }) {
    const row = this.at(input.id, input.version);

    const open =
      row?.status === 'active' &&
      row.exchangeVersion === null &&
      (row.refreshLeaseUntil === null ||
        row.refreshLeaseUntil.getTime() < this.clock);

    return Promise.resolve(
      open
        ? this.write(row, {
            refreshOwner: input.owner,
            refreshLeaseUntil: new Date(this.clock + input.leaseMs),
          })
        : undefined,
    );
  }

  renewRefreshLease(input: Lease & { leaseMs: number }) {
    const row = this.at(input.id, input.version);
    const owned = row?.refreshOwner === input.owner;

    if (row !== undefined && owned) {
      this.write(row, {
        refreshLeaseUntil: new Date(this.clock + input.leaseMs),
      });
    }

    return Promise.resolve(owned);
  }

  markExchangeStarted(input: Lease) {
    const row = this.at(input.id, input.version);

    const ok =
      row?.refreshOwner === input.owner &&
      row.exchangeVersion === null &&
      row.refreshLeaseUntil !== null &&
      row.refreshLeaseUntil.getTime() > this.clock;

    if (ok) {
      this.write(row, {
        exchangeVersion: input.version,
        exchangeStartedAt: new Date(this.clock),
      });
    }

    return Promise.resolve(ok);
  }

  clearExchangeStart(input: Lease) {
    const row = this.at(input.id, input.version);

    const ok =
      row?.refreshOwner === input.owner &&
      row.exchangeVersion === input.version;

    if (ok) this.write(row, { exchangeVersion: null, exchangeStartedAt: null });

    return Promise.resolve(ok);
  }

  releaseRefreshLease(input: Lease) {
    const row = this.at(input.id, input.version);

    const ok =
      row?.refreshOwner === input.owner && row.exchangeVersion === null;

    if (ok) this.write(row, { refreshOwner: null, refreshLeaseUntil: null });

    return Promise.resolve(ok);
  }

  markAbandonedExchangeNeedsLogin(input: {
    id: string;
    version: number;
    abandonedMs: number;
  }) {
    const row = this.at(input.id, input.version);

    const abandoned =
      row?.exchangeVersion === input.version &&
      row.refreshLeaseUntil !== null &&
      row.refreshLeaseUntil.getTime() < this.clock &&
      row.exchangeStartedAt !== null &&
      row.exchangeStartedAt.getTime() < this.clock - input.abandonedMs;

    return Promise.resolve(
      abandoned
        ? this.bump(row, { status: 'needs_login', ...CLEARED })
        : undefined,
    );
  }

  private at(id: string, version: number): Row | undefined {
    const row = this.rows.get(id);

    return row?.version === version ? row : undefined;
  }

  private write(row: Row, change: Partial<Row>): Row {
    const next = { ...row, ...change };
    this.rows.set(row.id, next);

    return next;
  }

  private bump(row: Row, change: Partial<Row>): Row {
    return this.write(row, {
      ...change,
      version: row.version + 1,
      updatedAt: new Date(this.clock),
    });
  }
}

export function createGrantRepositoryFake(): GrantRepositoryFake {
  return new GrantRepositoryFake();
}
