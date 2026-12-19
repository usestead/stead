import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';
import { PostgresJsDatabase } from 'drizzle-orm/postgres-js';

import {
  mcpGrantBindings,
  mcpOAuthLogins,
  type McpGrantBindingRow,
} from '../../db/schema';
import { inLane } from './credential-lane';
import { canonicalGrantKey } from './mcp-grant-key';
import type { BindingTarget, StoredDigest } from './owner-mcp-logins';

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

  /** The bindings of one Workspace root for one grant key, whatever their digest. */
  async ofTarget(
    ownerUserId: string,
    target: BindingTarget,
    key: BindingKey,
  ): Promise<ReadonlyArray<McpGrantBindingRow>> {
    const canonical = canonicalGrantKey(key);

    return inLane(this.db, { ownerUserId }, (tx) =>
      tx
        .select()
        .from(mcpGrantBindings)
        .where(
          and(
            eq(mcpGrantBindings.ownerUserId, ownerUserId),
            eq(mcpGrantBindings.machine, target.machine),
            eq(mcpGrantBindings.rootPath, target.rootPath),
            eq(mcpGrantBindings.resource, canonical.resource),
            eq(mcpGrantBindings.issuer, canonical.issuer),
          ),
        ),
    );
  }

  /**
   * Stores a confirmation in one transaction: it deletes the earlier
   * bindings that it supersedes, then writes the new one. An equal binding
   * stays as it is.
   */
  async confirm(
    ownerUserId: string,
    binding: BindingConfirmation,
    supersededIds: ReadonlyArray<string>,
  ): Promise<void> {
    await inLane(this.db, { ownerUserId }, async (tx) => {
      if (supersededIds.length > 0) {
        await tx
          .delete(mcpGrantBindings)
          .where(
            and(
              eq(mcpGrantBindings.ownerUserId, ownerUserId),
              inArray(mcpGrantBindings.id, [...supersededIds]),
            ),
          );
      }

      await tx
        .insert(mcpGrantBindings)
        .values({
          ownerUserId,
          machine: binding.machine,
          rootPath: binding.rootPath,
          serverName: binding.serverName,
          ...canonicalGrantKey(binding.key),
          definitionDigest: binding.digest.digest,
          digestKeyId: binding.digest.keyId,
        })
        .onConflictDoNothing();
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

      await tx
        .delete(mcpGrantBindings)
        .where(eq(mcpGrantBindings.id, binding.id));

      return true;
    });
  }
}
