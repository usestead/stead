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

function loginsOfKey(
  ownerUserId: string,
  key: { readonly resource: string; readonly issuer: string },
) {
  return and(
    eq(mcpOAuthLogins.ownerUserId, ownerUserId),
    eq(mcpOAuthLogins.resourceKey, key.resource),
    eq(mcpOAuthLogins.issuer, key.issuer),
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
   * claimed or not, then the grant row is locked, then every binding of the
   * key goes, then the grant (C1, L8).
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

      await tx.delete(mcpOAuthLogins).where(
        loginsOfKey(ownerUserId, {
          resource: grant.resource,
          issuer: grant.issuer,
        }),
      );

      // Lock the grant before the bindings go: a confirmation holds a share
      // lock on it while it writes a binding, so it either lands before this
      // delete of the bindings or sees no grant.
      const [locked] = await tx
        .select({ id: storedCredentials.id })
        .from(storedCredentials)
        .where(and(ownerGrantRows(ownerUserId), eq(storedCredentials.id, id)))
        .for('update');

      if (locked === undefined) return undefined;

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
