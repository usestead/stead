import { Inject, Injectable } from '@nestjs/common';
import { and, eq, isNull, ne, sql } from 'drizzle-orm';
import { PostgresJsDatabase } from 'drizzle-orm/postgres-js';

import {
  storedCredentials,
  type StoredCredentialKind,
  type StoredCredentialService,
} from '../../db/schema';

import type { SealedPayload } from './credential-cipher';
import { CLEAR_REFRESH_STATE, grantReplacement } from './grant-replacement';
import {
  inLane,
  laneOf,
  purgeKeyIds,
  type CredentialLane,
  type PurgeCounts,
  type PurgeInput,
  type Transaction,
} from './credential-lane';

export type { CredentialLane, PurgeCounts } from './credential-lane';

export type StoredCredentialRow = typeof storedCredentials.$inferSelect;

type Row = StoredCredentialRow;

function atVersion(id: string, version: number) {
  return sql`${storedCredentials.id} = ${id} and ${storedCredentials.version} = ${version}`;
}

type InsertInstallationInput = SealedPayload & {
  readonly id: string;
  readonly name: string;
  readonly service: StoredCredentialService;
  readonly kind: StoredCredentialKind;
  readonly expiresAt: Date | null;
  readonly accountLabel: string | null;
};

type ReplaceClientInput = SealedPayload & { readonly id: string };

/** What one issuer's registration work may do while it holds the lock. */
export type ClientRowOperations = {
  readonly find: () => Promise<Row | undefined>;
  /** Deletes the issuer's registration, if any, and stores this one. */
  readonly replace: (input: ReplaceClientInput) => Promise<Row>;
};

/** The reads and writes of one issuer's registration, on the lock holder's transaction. */
function clientRowOperations(
  tx: Transaction,
  issuer: string,
): ClientRowOperations {
  return {
    find: async () => {
      const [row] = await tx
        .select()
        .from(storedCredentials)
        .where(clientOfIssuer(issuer))
        .limit(1);

      return row;
    },
    replace: async (replacement) => {
      await tx.delete(storedCredentials).where(clientOfIssuer(issuer));

      const [row] = await tx
        .insert(storedCredentials)
        .values({
          id: replacement.id,
          ownerUserId: null,
          name: null,
          service: 'mcp',
          kind: 'oauth_client',
          issuer,
          keyId: replacement.keyId,
          payloadFormat: replacement.payloadFormat,
          payload: replacement.payload,
        })
        .returning();

      if (row === undefined)
        throw new Error('MCP client registration insert returned no row');

      return row;
    },
  };
}

function clientOfIssuer(issuer: string) {
  return and(
    eq(storedCredentials.service, 'mcp'),
    eq(storedCredentials.kind, 'oauth_client'),
    eq(storedCredentials.issuer, issuer),
  );
}

type GrantKey = { readonly resource: string; readonly issuer: string };

/**
 * The grants of one holder (`null`: the installation), narrowed to one
 * resource, or to the one grant of a resource and issuer.
 */
function grantsOf(holder: string | null, key?: Partial<GrantKey>) {
  return and(
    eq(storedCredentials.service, 'mcp'),
    eq(storedCredentials.kind, 'oauth'),
    holder === null
      ? isNull(storedCredentials.ownerUserId)
      : eq(storedCredentials.ownerUserId, holder),
    key?.resource === undefined
      ? undefined
      : eq(storedCredentials.resource, key.resource),
    key?.issuer === undefined
      ? undefined
      : eq(storedCredentials.issuer, key.issuer),
  );
}

type InsertGrantInput = SealedPayload & {
  readonly id: string;
  readonly resource: string;
  readonly issuer: string;
  readonly expiresAt: Date | null;
};

type ReplaceGrantInput = SealedPayload & {
  readonly id: string;
  readonly expectedVersion: number;
  readonly expiresAt: Date | null;
};

/** One process's hold on the refresh of one row version. */
type LeaseHolder = {
  readonly id: string;
  readonly version: number;
  readonly owner: string;
};

type LeaseRequest = LeaseHolder & { readonly leaseMs: number };

type ReplacePayloadInput = SealedPayload & {
  readonly id: string;
  readonly expectedVersion: number;
  readonly expiresAt: Date | null;
  readonly accountLabel: string | null;
};

@Injectable()
export class StoredCredentialRepository {
  constructor(
    @Inject('DB_DEV')
    private readonly db: PostgresJsDatabase,
  ) {}

  async findInstallationByName(name: string): Promise<Row | undefined> {
    return inLane(this.db, 'system', async (tx) => {
      const [row] = await tx
        .select()
        .from(storedCredentials)
        .where(eq(storedCredentials.name, name))
        .limit(1);

      return row;
    });
  }

  async insertInstallation(input: InsertInstallationInput): Promise<Row> {
    return inLane(this.db, 'system', async (tx) => {
      const rows = await tx
        .insert(storedCredentials)
        .values({
          id: input.id,
          ownerUserId: null,
          name: input.name,
          service: input.service,
          kind: input.kind,
          keyId: input.keyId,
          payloadFormat: input.payloadFormat,
          payload: input.payload,
          expiresAt: input.expiresAt,
          accountLabel: input.accountLabel,
        })
        .returning();

      const row = rows[0];

      if (row === undefined)
        throw new Error('stored Credential insert returned no row');

      return row;
    });
  }

  async replacePayload(
    input: ReplacePayloadInput,
    lane: CredentialLane = 'system',
  ): Promise<Row | undefined> {
    return inLane(this.db, lane, async (tx) => {
      const [row] = await tx
        .update(storedCredentials)
        .set({
          keyId: input.keyId,
          payloadFormat: input.payloadFormat,
          payload: input.payload,
          expiresAt: input.expiresAt,
          accountLabel: input.accountLabel,
          status: 'active',
          version: sql`${storedCredentials.version} + 1`,
          ...CLEAR_REFRESH_STATE,
          updatedAt: sql`now()`,
        })
        .where(atVersion(input.id, input.expectedVersion))
        .returning();

      return row;
    });
  }
  async reencrypt(
    input: {
      readonly id: string;
      readonly expectedVersion: number;
    } & SealedPayload,
  ): Promise<Row | undefined> {
    return inLane(this.db, 'rotation', async (tx) => {
      const [row] = await tx
        .update(storedCredentials)
        .set({
          keyId: input.keyId,
          payloadFormat: input.payloadFormat,
          payload: input.payload,
          version: sql`${storedCredentials.version} + 1`,
          ...CLEAR_REFRESH_STATE,
          updatedAt: sql`now()`,
        })
        .where(sql`${atVersion(input.id, input.expectedVersion)}
          and ${storedCredentials.exchangeVersion} is null
          and (${storedCredentials.refreshLeaseUntil} is null or ${storedCredentials.refreshLeaseUntil} <= now())`)
        .returning();

      return row;
    });
  }

  /**
   * Rewrites only the sealed payload, and only while no refresh holds a lease
   * or has an exchange in flight: such a write bumps `version`, which would
   * strand a peer's exchange and burn a rotating refresh token. The status,
   * the generation and the expiry stay as they are.
   */
  async replacePayloadWhenIdle(
    input: {
      readonly id: string;
      readonly expectedVersion: number;
    } & SealedPayload,
    lane: CredentialLane = 'system',
  ): Promise<Row | undefined> {
    return inLane(this.db, lane, async (tx) => {
      const [row] = await tx
        .update(storedCredentials)
        .set({
          keyId: input.keyId,
          payloadFormat: input.payloadFormat,
          payload: input.payload,
          version: sql`${storedCredentials.version} + 1`,
          updatedAt: sql`now()`,
        })
        .where(sql`${atVersion(input.id, input.expectedVersion)}
          and ${storedCredentials.exchangeVersion} is null
          and (${storedCredentials.refreshLeaseUntil} is null or ${storedCredentials.refreshLeaseUntil} <= now())`)
        .returning();

      return row;
    });
  }

  async markNeedsLogin(
    input: {
      readonly id: string;
      readonly expectedVersion: number;
    },
    lane: CredentialLane = 'system',
  ): Promise<Row | undefined> {
    return inLane(this.db, lane, async (tx) => {
      const [row] = await tx
        .update(storedCredentials)
        .set({
          status: 'needs_login',
          version: sql`${storedCredentials.version} + 1`,
          ...CLEAR_REFRESH_STATE,
          updatedAt: sql`now()`,
        })
        .where(atVersion(input.id, input.expectedVersion))
        .returning();

      return row;
    });
  }

  async deleteById(input: {
    readonly id: string;
    readonly expectedVersion: number;
  }): Promise<boolean> {
    return inLane(this.db, 'system', async (tx) => {
      const deleted = await tx
        .delete(storedCredentials)
        .where(atVersion(input.id, input.expectedVersion));

      return (deleted.count ?? 0) > 0;
    });
  }

  /**
   * The distinct key ids of every row, owner rows included, through the
   * aggregate function: no ciphertext, owner id, or row id (T13).
   */
  async keyIdsInUse(): Promise<ReadonlyArray<string>> {
    const rows = await this.db.execute<{ key_id: string }>(
      sql`select stead_stored_credential_key_ids() as key_id`,
    );

    return rows.map((row) => row.key_id);
  }

  /** Every row, owner rows included: rotation re-encrypts all of them. */
  async listRowsForRotation(): Promise<ReadonlyArray<Row>> {
    return inLane(this.db, 'rotation', async (tx) =>
      tx.select().from(storedCredentials),
    );
  }

  /** See `purgeKeyIds` of `credential-lane.ts`. */
  async purgeKeyIds(input: PurgeInput): Promise<PurgeCounts> {
    return purgeKeyIds(this.db, input);
  }

  /** The named installation rows for status: MCP grants and registrations are not listed. */
  async listInstallation(): Promise<ReadonlyArray<Row>> {
    return inLane(this.db, 'system', async (tx) =>
      tx
        .select()
        .from(storedCredentials)
        .where(ne(storedCredentials.service, 'mcp')),
    );
  }

  async findClientByIssuer(issuer: string): Promise<Row | undefined> {
    return inLane(this.db, 'system', (tx) =>
      clientRowOperations(tx, issuer).find(),
    );
  }

  /**
   * Runs `work` in one transaction that holds the advisory lock of `issuer`.
   * Waiters give up after `lockTimeoutMs` with a lock-timeout error. `work`
   * may send one bounded request while the lock is held: no other path holds
   * a transaction across an outbound request.
   */
  async withClientIssuerLock<T>(
    input: { readonly issuer: string; readonly lockTimeoutMs: number },
    work: (operations: ClientRowOperations) => Promise<T>,
  ): Promise<T> {
    return inLane(this.db, 'system', async (tx) => {
      await tx.execute(
        sql`select set_config('lock_timeout', ${`${input.lockTimeoutMs}ms`}, true)`,
      );

      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${input.issuer}::text, 0))`,
      );

      return work(clientRowOperations(tx, input.issuer));
    });
  }

  /** The installation grant of one canonical resource and issuer. */
  findInstallationGrant(key: GrantKey): Promise<Row | undefined> {
    return this.findOwnerGrant(null, key);
  }

  async listInstallationGrants(): Promise<ReadonlyArray<Row>> {
    return inLane(this.db, 'system', async (tx) =>
      tx.select().from(storedCredentials).where(grantsOf(null)),
    );
  }

  /** The grant of one holder (`null`: the installation) for one key, on that holder's lane. */
  async findOwnerGrant(
    holder: string | null,
    key: GrantKey,
  ): Promise<Row | undefined> {
    return inLane(this.db, laneOf({ ownerUserId: holder }), async (tx) => {
      const [row] = await tx
        .select()
        .from(storedCredentials)
        .where(grantsOf(holder, key))
        .limit(1);

      return row;
    });
  }

  /**
   * The grants of one holder for one canonical resource, whatever the issuer,
   * on that holder's lane.
   */
  async listResourceGrants(
    holder: string | null,
    resource: string,
  ): Promise<ReadonlyArray<Row>> {
    return inLane(this.db, laneOf({ ownerUserId: holder }), async (tx) =>
      tx.select().from(storedCredentials).where(grantsOf(holder, { resource })),
    );
  }

  async insertInstallationGrant(input: InsertGrantInput): Promise<Row> {
    return inLane(this.db, 'system', async (tx) => {
      const [row] = await tx
        .insert(storedCredentials)
        .values({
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
        })
        .returning();

      if (row === undefined)
        throw new Error('MCP grant insert returned no row');

      return row;
    });
  }

  async replaceGrant(input: ReplaceGrantInput): Promise<Row | undefined> {
    return inLane(this.db, 'system', async (tx) => {
      const [row] = await tx
        .update(storedCredentials)
        .set(grantReplacement(input))
        .where(atVersion(input.id, input.expectedVersion))
        .returning();

      return row;
    });
  }

  async findById(
    id: string,
    lane: CredentialLane = 'system',
  ): Promise<Row | undefined> {
    return inLane(this.db, lane, async (tx) => {
      const [row] = await tx
        .select()
        .from(storedCredentials)
        .where(eq(storedCredentials.id, id))
        .limit(1);

      return row;
    });
  }

  async takeRefreshLease(
    input: LeaseRequest,
    lane: CredentialLane = 'system',
  ): Promise<Row | undefined> {
    return inLane(this.db, lane, async (tx) => {
      const [row] = await tx
        .update(storedCredentials)
        .set({
          refreshOwner: input.owner,
          refreshLeaseUntil: sql`now() + make_interval(secs => ${input.leaseMs} / 1000.0)`,
        })
        .where(sql`${atVersion(input.id, input.version)}
          and ${storedCredentials.status} = 'active'
          and ${storedCredentials.exchangeVersion} is null
          and (${storedCredentials.refreshLeaseUntil} is null or ${storedCredentials.refreshLeaseUntil} < now())`)
        .returning();

      return row;
    });
  }

  async renewRefreshLease(
    input: LeaseRequest,
    lane: CredentialLane = 'system',
  ): Promise<boolean> {
    return inLane(this.db, lane, async (tx) => {
      const rows = await tx
        .update(storedCredentials)
        .set({
          refreshLeaseUntil: sql`now() + make_interval(secs => ${input.leaseMs} / 1000.0)`,
        })
        .where(
          sql`${atVersion(input.id, input.version)} and ${storedCredentials.refreshOwner} = ${input.owner}`,
        )
        .returning({ id: storedCredentials.id });

      return rows.length > 0;
    });
  }

  async markExchangeStarted(
    input: LeaseHolder,
    lane: CredentialLane = 'system',
  ): Promise<boolean> {
    return inLane(this.db, lane, async (tx) => {
      const rows = await tx
        .update(storedCredentials)
        .set({
          exchangeVersion: input.version,
          exchangeStartedAt: sql`now()`,
        })
        .where(sql`${atVersion(input.id, input.version)}
          and ${storedCredentials.refreshOwner} = ${input.owner}
          and ${storedCredentials.exchangeVersion} is null
          and ${storedCredentials.refreshLeaseUntil} > now()`)
        .returning({ id: storedCredentials.id });

      return rows.length > 0;
    });
  }

  async clearExchangeStart(
    input: LeaseHolder,
    lane: CredentialLane = 'system',
  ): Promise<boolean> {
    return inLane(this.db, lane, async (tx) => {
      const rows = await tx
        .update(storedCredentials)
        .set({ exchangeVersion: null, exchangeStartedAt: null })
        .where(sql`${atVersion(input.id, input.version)}
          and ${storedCredentials.refreshOwner} = ${input.owner}
          and ${storedCredentials.exchangeVersion} = ${input.version}`)
        .returning({ id: storedCredentials.id });

      return rows.length > 0;
    });
  }

  async releaseRefreshLease(
    input: LeaseHolder,
    lane: CredentialLane = 'system',
  ): Promise<boolean> {
    return inLane(this.db, lane, async (tx) => {
      const rows = await tx
        .update(storedCredentials)
        .set({ refreshOwner: null, refreshLeaseUntil: null })
        .where(sql`${atVersion(input.id, input.version)}
          and ${storedCredentials.refreshOwner} = ${input.owner}
          and ${storedCredentials.exchangeVersion} is null`)
        .returning({ id: storedCredentials.id });

      return rows.length > 0;
    });
  }

  async markAbandonedExchangeNeedsLogin(
    input: {
      readonly id: string;
      readonly version: number;
      readonly abandonedMs: number;
    },
    lane: CredentialLane = 'system',
  ): Promise<Row | undefined> {
    return inLane(this.db, lane, async (tx) => {
      const [row] = await tx
        .update(storedCredentials)
        .set({
          status: 'needs_login',
          version: sql`${storedCredentials.version} + 1`,
          ...CLEAR_REFRESH_STATE,
          updatedAt: sql`now()`,
        })
        .where(sql`${atVersion(input.id, input.version)}
          and ${storedCredentials.exchangeVersion} = ${input.version}
          and ${storedCredentials.refreshLeaseUntil} < now()
          and ${storedCredentials.exchangeStartedAt} < now() - interval '1 millisecond' * ${input.abandonedMs}`)
        .returning();

      return row;
    });
  }
}
