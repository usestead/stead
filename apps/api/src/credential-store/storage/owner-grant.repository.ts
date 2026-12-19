import { Inject, Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { PostgresJsDatabase } from 'drizzle-orm/postgres-js';

import { storedCredentials } from '../../db/schema';
import { inLane } from './credential-lane';
import type { StoredCredentialRow } from './stored-credential.repository';

function ownerGrantRows(ownerUserId: string) {
  return and(
    eq(storedCredentials.service, 'mcp'),
    eq(storedCredentials.kind, 'oauth'),
    eq(storedCredentials.ownerUserId, ownerUserId),
  );
}

/**
 * The MCP grants of owners. Every method runs on the lane of the owner it
 * names, so row-level security, not the `where` clause, keeps another
 * owner's rows out (T8).
 */
@Injectable()
export class OwnerGrantRepository {
  constructor(
    @Inject('DB_DEV')
    private readonly db: PostgresJsDatabase,
  ) {}

  async list(ownerUserId: string): Promise<ReadonlyArray<StoredCredentialRow>> {
    return inLane(this.db, { ownerUserId }, async (tx) =>
      tx.select().from(storedCredentials).where(ownerGrantRows(ownerUserId)),
    );
  }

  /** One grant by id: another owner's id finds nothing. */
  async find(
    ownerUserId: string,
    id: string,
  ): Promise<StoredCredentialRow | undefined> {
    return inLane(this.db, { ownerUserId }, async (tx) => {
      const [row] = await tx
        .select()
        .from(storedCredentials)
        .where(and(ownerGrantRows(ownerUserId), eq(storedCredentials.id, id)))
        .limit(1);

      return row;
    });
  }

  /** Deletes one grant at the version it read. */
  async delete(
    ownerUserId: string,
    input: { readonly id: string; readonly expectedVersion: number },
  ): Promise<boolean> {
    return inLane(this.db, { ownerUserId }, async (tx) => {
      const deleted = await tx
        .delete(storedCredentials)
        .where(
          and(
            ownerGrantRows(ownerUserId),
            sql`${storedCredentials.id} = ${input.id} and ${storedCredentials.version} = ${input.expectedVersion}`,
          ),
        );

      return (deleted.count ?? 0) > 0;
    });
  }
}
