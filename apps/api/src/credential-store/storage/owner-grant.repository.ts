import { Inject, Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { PostgresJsDatabase } from 'drizzle-orm/postgres-js';

import {
  mcpGrantBindings,
  mcpOAuthLogins,
  storedCredentials,
} from '../../db/schema';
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

  /**
   * A grant disconnect, in one transaction: the login rows of the key first,
   * claimed or not, then every binding of the key, then the grant (C1, L8).
   * Returns the row it deleted, or `undefined` when the owner holds no grant
   * with this id. A completion deletes its login row before it writes the
   * grant, so the two run one after the other.
   */
  async disconnect(
    ownerUserId: string,
    id: string,
  ): Promise<StoredCredentialRow | undefined> {
    return inLane(this.db, { ownerUserId }, async (tx) => {
      const [grant] = await tx
        .select()
        .from(storedCredentials)
        .where(and(ownerGrantRows(ownerUserId), eq(storedCredentials.id, id)))
        .limit(1);

      if (grant?.resource == null || grant.issuer === null) return undefined;

      await tx
        .delete(mcpOAuthLogins)
        .where(
          and(
            eq(mcpOAuthLogins.ownerUserId, ownerUserId),
            eq(mcpOAuthLogins.resourceKey, grant.resource),
            eq(mcpOAuthLogins.issuer, grant.issuer),
          ),
        );

      await tx
        .delete(mcpGrantBindings)
        .where(
          and(
            eq(mcpGrantBindings.ownerUserId, ownerUserId),
            eq(mcpGrantBindings.resource, grant.resource),
            eq(mcpGrantBindings.issuer, grant.issuer),
          ),
        );

      const [removed] = await tx
        .delete(storedCredentials)
        .where(and(ownerGrantRows(ownerUserId), eq(storedCredentials.id, id)))
        .returning();

      return removed;
    });
  }
}
