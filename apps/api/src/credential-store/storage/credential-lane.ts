import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';

import type { StoredCredentialKind } from '../../db/schema';

export type Transaction = Parameters<
  Parameters<PostgresJsDatabase['transaction']>[0]
>[0];

/**
 * Which rows of `stored_credentials` a transaction can reach. `system` reaches
 * installation rows only. `rotation` adds owner rows through the re-key
 * policy, which can read and update them but neither insert nor delete one;
 * only key rotation uses it. An owner lane reaches the rows of that owner
 * only, as `runAs` does.
 */
export type CredentialLane =
  | 'system'
  | 'rotation'
  | { readonly ownerUserId: string };

/**
 * The lane of the holder of a row that a caller read: an owner row comes only
 * from that owner's lane, so its owner id is the lane to write it on.
 */
export function laneOf(row: {
  readonly ownerUserId: string | null;
}): CredentialLane {
  return row.ownerUserId === null ? 'system' : { ownerUserId: row.ownerUserId };
}

const SYSTEM_MARKER = sql`select set_config('app.credential_system', '1', true)`;

/** Only `credential:rotate-keys` sets this marker: it opens owner rows to the re-key policy. */
const REKEY_MARKER = sql`select set_config('app.credential_rekey', '1', true)`;

/** Only `credential:rotate-keys --purge-missing` sets this marker: the purge function refuses without it. */
const PURGE_MARKER = sql`select set_config('app.credential_purge', '1', true)`;

/** Runs `operation` in one transaction on `lane`; every setting is transaction-local. */
export function inLane<T>(
  db: PostgresJsDatabase,
  lane: CredentialLane,
  operation: (tx: Transaction) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    if (lane === 'system' || lane === 'rotation') {
      await tx.execute(SYSTEM_MARKER);
    } else {
      // As `runAs`: an empty identity is a caller defect, not a scope.
      if (lane.ownerUserId.trim() === '')
        throw new Error('an owner lane needs an owner id');

      await tx.execute(
        sql`select set_config('app.current_user_id', ${lane.ownerUserId}, true)`,
      );
    }

    if (lane === 'rotation') await tx.execute(REKEY_MARKER);

    return operation(tx);
  });
}

/** The rows that one purge deleted, or would delete in a dry run, for each kind. */
export type PurgeCounts = Readonly<
  Partial<Record<StoredCredentialKind, number>>
>;

export type PurgeInput = {
  readonly missingKeyIds: ReadonlyArray<string>;
  readonly confirm: boolean;
};

class DryRun extends Error {
  constructor(readonly counts: PurgeCounts) {
    super('purge dry run');
  }
}

const purgeRow = z.object({
  credential_kind: z.enum(['api_key', 'oauth', 'oauth_client', 'header']),
  deleted_rows: z.coerce.number().int(),
});

/**
 * Deletes every row whose key id is in `missingKeyIds` through the purge
 * function, in one transaction with the purge marker and no identity or
 * system marker. It matches the key id only, decrypts nothing, and returns
 * the counts for each kind. Without `confirm` it rolls back and still
 * returns the counts, so a dry run reports what it would delete.
 */
export async function purgeKeyIds(
  db: PostgresJsDatabase,
  input: PurgeInput,
): Promise<PurgeCounts> {
  try {
    return await db.transaction(async (tx) => {
      await tx.execute(PURGE_MARKER);

      const rows = await tx.execute(
        sql`select credential_kind, deleted_rows from stead_purge_stored_credentials(array[${sql.join(
          input.missingKeyIds.map((keyId) => sql`${keyId}`),
          sql`, `,
        )}]::text[])`,
      );

      const counts: PurgeCounts = Object.fromEntries(
        z
          .array(purgeRow)
          .parse(rows)
          .map((row) => [row.credential_kind, row.deleted_rows]),
      );

      if (!input.confirm) throw new DryRun(counts);

      return counts;
    });
  } catch (error) {
    if (error instanceof DryRun) return error.counts;

    throw error;
  }
}
