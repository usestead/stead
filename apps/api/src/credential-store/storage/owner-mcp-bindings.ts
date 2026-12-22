import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq } from 'drizzle-orm';
import { PostgresJsDatabase } from 'drizzle-orm/postgres-js';

import {
  mcpGrantBindings,
  mcpOAuthLogins,
  storedCredentials,
  type McpGrantBindingRow,
} from '../../db/schema';
import { inLane } from './credential-lane';
import { canonicalGrantKey } from './mcp-grant-key';
import {
  replaceBinding,
  type BindingTarget,
  type StoredDigest,
  type SupersededPick,
} from './owner-mcp-logins';

/** The grant key of a binding: the canonical resource and the exact issuer. */
export type BindingKey = {
  readonly resource: string;
  readonly issuer: string;
};

export type BindingConfirmation = BindingTarget & {
  readonly serverName: string;
  readonly key: BindingKey;
  readonly digest: StoredDigest;
};

function ownerGrantOf(ownerUserId: string, key: BindingKey) {
  return and(
    eq(storedCredentials.service, 'mcp'),
    eq(storedCredentials.kind, 'oauth'),
    eq(storedCredentials.ownerUserId, ownerUserId),
    eq(storedCredentials.resource, key.resource),
    eq(storedCredentials.issuer, key.issuer),
  );
}

/**
 * The grant bindings of owners (add-owner-mcp-oauth D8). Every method runs
 * on the lane of the owner it names, so row-level security keeps another
 * owner's rows out (T8).
 */
@Injectable()
export class OwnerMcpBindings {
  constructor(
    @Inject('DB_DEV')
    private readonly db: PostgresJsDatabase,
  ) {}

  /** Every binding of the owner, the oldest first. */
  list(ownerUserId: string): Promise<ReadonlyArray<McpGrantBindingRow>> {
    return inLane(this.db, { ownerUserId }, (tx) =>
      tx
        .select()
        .from(mcpGrantBindings)
        .where(eq(mcpGrantBindings.ownerUserId, ownerUserId))
        .orderBy(asc(mcpGrantBindings.createdAt), asc(mcpGrantBindings.id)),
    );
  }

  /** The bindings of one Workspace entry, whatever their grant key and digest. */
  async ofEntry(
    ownerUserId: string,
    target: BindingTarget,
    serverName: string,
  ): Promise<ReadonlyArray<McpGrantBindingRow>> {
    return inLane(this.db, { ownerUserId }, (tx) =>
      tx
        .select()
        .from(mcpGrantBindings)
        .where(
          and(
            eq(mcpGrantBindings.ownerUserId, ownerUserId),
            eq(mcpGrantBindings.machine, target.machine),
            eq(mcpGrantBindings.rootPath, target.rootPath),
            eq(mcpGrantBindings.serverName, serverName),
          ),
        ),
    );
  }

  /**
   * Stores a confirmation in one transaction: it takes the update lock on the
   * owner grant of the key, then reads the bindings of the target and key and
   * replaces those that `supersede` picks with the new one. An equal binding
   * stays as it is. The lock makes concurrent confirmations and completions of
   * one key run one after the other, so two of them never leave two bindings
   * of one entry (N27). Without that grant it writes nothing and returns
   * `false`: a grant disconnect locks the grant before it deletes the
   * bindings, so no binding outlives its grant.
   */
  async confirm(
    ownerUserId: string,
    binding: BindingConfirmation,
    supersede: SupersededPick,
  ): Promise<boolean> {
    const key = canonicalGrantKey(binding.key);

    return inLane(this.db, { ownerUserId }, async (tx) => {
      const [grant] = await tx
        .select({ id: storedCredentials.id })
        .from(storedCredentials)
        .where(ownerGrantOf(ownerUserId, key))
        .for('update');

      if (grant === undefined) return false;

      await replaceBinding(
        tx,
        ownerUserId,
        {
          machine: binding.machine,
          rootPath: binding.rootPath,
          serverName: binding.serverName,
          ...key,
          digest: binding.digest,
        },
        supersede,
      );

      return true;
    });
  }

  /**
   * A binding disconnect, in one transaction: it deletes the login rows of
   * the same target, resource, and issuer first, claimed or not and whatever
   * their digest, then the binding. A login that started after a key
   * rotation stores its digest under another key, so a digest match would
   * miss it. Returns whether the owner held the binding.
   */
  async disconnect(ownerUserId: string, id: string): Promise<boolean> {
    return inLane(this.db, { ownerUserId }, async (tx) => {
      const [binding] = await tx
        .select()
        .from(mcpGrantBindings)
        .where(
          and(
            eq(mcpGrantBindings.ownerUserId, ownerUserId),
            eq(mcpGrantBindings.id, id),
          ),
        )
        .limit(1);

      if (binding === undefined) return false;

      await tx
        .delete(mcpOAuthLogins)
        .where(
          and(
            eq(mcpOAuthLogins.ownerUserId, ownerUserId),
            eq(mcpOAuthLogins.machine, binding.machine),
            eq(mcpOAuthLogins.rootPath, binding.rootPath),
            eq(mcpOAuthLogins.resourceKey, binding.resource),
            eq(mcpOAuthLogins.issuer, binding.issuer),
          ),
        );

      // A completion that waited on those login rows may have replaced the
      // binding with a row of the same entry under another key: it goes too.
      await tx
        .delete(mcpGrantBindings)
        .where(
          and(
            eq(mcpGrantBindings.ownerUserId, ownerUserId),
            eq(mcpGrantBindings.machine, binding.machine),
            eq(mcpGrantBindings.rootPath, binding.rootPath),
            eq(mcpGrantBindings.serverName, binding.serverName),
            eq(mcpGrantBindings.resource, binding.resource),
            eq(mcpGrantBindings.issuer, binding.issuer),
          ),
        );

      return true;
    });
  }
}
