import { randomUUID } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';

import { pgErrorCode } from '../../db/pg-error';
import type { CredentialKeyRing } from '../credential-keys';
import { CREDENTIAL_KEY_RING } from '../keys/credential-key-ring';
import { canonicalGrantKey } from './mcp-grant-key';
import {
  CredentialDecryptError,
  openMcpGrant,
  sealPayload,
  type McpGrantSecret,
} from './credential-cipher';
import {
  StoredCredentialRepository,
  type StoredCredentialRow,
} from './stored-credential.repository';

const UNIQUE_VIOLATION = '23505';
const WRITE_ATTEMPTS = 3;

/** What `mcp:status` shows of a stored grant: no payload, so no key is needed. */
export type McpGrantSummary = {
  readonly id: string;
  readonly version: number;
  readonly resource: string;
  readonly issuer: string;
  readonly status: StoredCredentialRow['status'];
  readonly keyConfigured: boolean;
  readonly expiresAt: Date | null;
};

export type McpGrantKey = {
  readonly resource: string;
  readonly issuer: string;
};

/**
 * What a login found of its grant at its start: the row and its generation,
 * or no row. Its completion writes only while this still holds.
 */
export type McpGrantFence = {
  readonly id: string;
  readonly generation: number | null;
} | null;

export function stillHolds(
  current: StoredCredentialRow | undefined,
  fence: McpGrantFence,
): boolean {
  if (current === undefined || fence === null) {
    return current === undefined && fence === null;
  }

  return (
    current.id === fence.id && current.grantGeneration === fence.generation
  );
}

/** The row fields an installation grant's ciphertext is bound to. */
function grantBinding(
  id: string,
  key: McpGrantKey,
): Parameters<typeof sealPayload>[1] {
  return {
    id,
    ownerUserId: null,
    name: null,
    service: 'mcp',
    kind: 'oauth',
    ...key,
  };
}

type GrantRepository = Pick<
  StoredCredentialRepository,
  | 'findInstallationGrant'
  | 'listInstallationGrants'
  | 'insertInstallationGrant'
  | 'replaceGrant'
  | 'deleteById'
>;

/** The installation grants of OAuth MCP servers, keyed by canonical resource and issuer. */
@Injectable()
export class McpGrants {
  constructor(
    @Inject(StoredCredentialRepository)
    private readonly repository: GrantRepository,
    @Inject(CREDENTIAL_KEY_RING)
    private readonly ring: CredentialKeyRing,
  ) {}

  async summary(key: McpGrantKey): Promise<McpGrantSummary | undefined> {
    const row = await this.repository.findInstallationGrant(
      canonicalGrantKey(key),
    );

    return row === undefined ? undefined : this.summarize(row);
  }

  async list(): Promise<ReadonlyArray<McpGrantSummary>> {
    const rows = await this.repository.listInstallationGrants();

    return rows.map((row) => this.summarize(row));
  }

  async fence(key: McpGrantKey): Promise<McpGrantFence> {
    const row = await this.repository.findInstallationGrant(
      canonicalGrantKey(key),
    );

    return row === undefined
      ? null
      : { id: row.id, generation: row.grantGeneration };
  }

  /** The scope that the last `insufficient_scope` challenge asked for, for the next login. */
  async challengeScope(key: McpGrantKey): Promise<string | undefined> {
    const row = await this.repository.findInstallationGrant(
      canonicalGrantKey(key),
    );

    return row === undefined ? undefined : this.open(row)?.challengeScope;
  }

  /**
   * Stores a login's grant. A stored grant stays until this write succeeds:
   * it replaces the row at the version it read, or inserts, and a lost race
   * reads again. It writes only while `fence`, what the login found at its
   * start, still holds, so a login cannot recreate a grant that a disconnect
   * deleted or replace another login's grant. A refresh keeps the generation.
   * Returns `undefined` when the fence fails or three attempts all lost.
   */
  async save(
    grant: McpGrantSecret,
    expiresAt: Date | null,
    fence: McpGrantFence,
  ): Promise<{ readonly id: string } | undefined> {
    const key = canonicalGrantKey(grant);

    for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt += 1) {
      const current = await this.repository.findInstallationGrant(key);

      if (!stillHolds(current, fence)) return undefined;

      const id = current?.id ?? randomUUID();
      const sealed = sealPayload(this.ring, grantBinding(id, key), grant);

      if (current === undefined) {
        const inserted = await this.insert({
          id,
          ...key,
          ...sealed,
          expiresAt,
        });

        if (inserted) return { id };
        continue;
      }

      const replaced = await this.repository.replaceGrant({
        id,
        expectedVersion: current.version,
        ...sealed,
        expiresAt,
      });

      if (replaced !== undefined) return { id };
    }

    return undefined;
  }

  /**
   * Deletes the grant at the version it read, and reads again when a refresh
   * moved the version first, so a disconnect during a refresh still ends in a
   * deleted row. The refresh token comes back only when this process holds the
   * key that encrypted it, and it comes from the row actually deleted: a grant
   * whose key the operator removed is deleted without it. Returns
   * `{ deleted: false }` when no grant exists or three attempts all lost.
   */
  async remove(
    key: McpGrantKey,
  ): Promise<
    | { readonly deleted: false }
    | { readonly deleted: true; readonly grant?: McpGrantSecret }
  > {
    const canonical = canonicalGrantKey(key);

    for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt += 1) {
      const row = await this.repository.findInstallationGrant(canonical);

      if (row === undefined) return { deleted: false };

      const grant = this.open(row);

      const deleted = await this.repository.deleteById({
        id: row.id,
        expectedVersion: row.version,
      });

      if (deleted) {
        return grant === undefined
          ? { deleted: true }
          : { deleted: true, grant };
      }
    }

    return { deleted: false };
  }

  private async insert(
    input: Parameters<GrantRepository['insertInstallationGrant']>[0],
  ): Promise<boolean> {
    try {
      await this.repository.insertInstallationGrant(input);

      return true;
    } catch (error) {
      if (pgErrorCode(error) !== UNIQUE_VIOLATION) throw error;

      return false;
    }
  }

  private summarize(row: StoredCredentialRow): McpGrantSummary {
    return {
      id: row.id,
      version: row.version,
      resource: row.resource ?? '',
      issuer: row.issuer ?? '',
      status: row.status,
      keyConfigured: this.ring.byId.has(row.keyId),
      expiresAt: row.expiresAt,
    };
  }

  private open(row: StoredCredentialRow): McpGrantSecret | undefined {
    try {
      return openMcpGrant(this.ring, row, row);
    } catch (error) {
      if (error instanceof CredentialDecryptError) return undefined;

      throw error;
    }
  }
}
