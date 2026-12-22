import { Inject, Injectable } from '@nestjs/common';

import type { CredentialKeyRing } from '../credential-keys';
import { CREDENTIAL_KEY_RING } from '../keys/credential-key-ring';
import {
  CredentialDecryptError,
  openMcpGrant,
  type McpGrantSecret,
} from './credential-cipher';
import { OwnerGrantRepository } from './owner-grant.repository';
import type { StoredCredentialRow } from './stored-credential.repository';

/** The states `credential:status` names, for a grant that exists. */
export type OwnerGrantState = 'active' | 'needs login' | 'key missing';

/** What an owner sees of one of their grants: no payload and no token. */
export type OwnerGrantSummary = {
  readonly id: string;
  readonly resource: string;
  readonly issuer: string;
  readonly state: OwnerGrantState;
  readonly expiresAt: Date | null;
};

export type OwnerGrantRemoval =
  | { readonly deleted: false }
  | { readonly deleted: true; readonly grant?: McpGrantSecret };

/**
 * The MCP grants of owners. Every method takes the owner from the caller's
 * session and reads and writes only on that owner's RLS lane (T8), so an id
 * of another owner's grant finds nothing.
 */
@Injectable()
export class OwnerMcpGrants {
  constructor(
    @Inject(OwnerGrantRepository)
    private readonly repository: Pick<
      OwnerGrantRepository,
      'list' | 'disconnect'
    >,
    @Inject(CREDENTIAL_KEY_RING)
    private readonly ring: CredentialKeyRing,
  ) {}

  async list(ownerUserId: string): Promise<ReadonlyArray<OwnerGrantSummary>> {
    const rows = await this.repository.list(ownerUserId);

    return rows.map((row) => this.summarize(row));
  }

  /**
   * Disconnects the grant: its login rows, its bindings, and the grant go in
   * one transaction. The grant comes back only when this process holds the
   * key that encrypted it, so the caller can revoke its token.
   */
  async remove(ownerUserId: string, id: string): Promise<OwnerGrantRemoval> {
    const row = await this.repository.disconnect(ownerUserId, id);

    if (row === undefined) return { deleted: false };

    const grant = this.open(row);

    return grant === undefined ? { deleted: true } : { deleted: true, grant };
  }

  private summarize(row: StoredCredentialRow): OwnerGrantSummary {
    const state: OwnerGrantState = !this.ring.byId.has(row.keyId)
      ? 'key missing'
      : row.status === 'needs_login'
        ? 'needs login'
        : 'active';

    return {
      id: row.id,
      resource: row.resource ?? '',
      issuer: row.issuer ?? '',
      state,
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
