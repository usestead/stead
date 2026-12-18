import { randomUUID } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';

import { pgErrorCode } from '../db/pg-error';

import type { CredentialKeyRing } from './credential-keys';
import { CREDENTIAL_KEY_RING } from './keys/credential-key-ring';
import { canonicalIssuerKey } from './mcp-grant-key';
import {
  CredentialDecryptError,
  openMcpClient,
  sealPayload,
  type McpClientSecret,
} from './storage/credential-cipher';
import {
  StoredCredentialRepository,
  type ClientRowOperations,
  type StoredCredentialRow,
} from './storage/stored-credential.repository';

export type TokenEndpointAuthMethod =
  McpClientSecret['tokenEndpointAuthMethod'];

export type McpClientRegistration = McpClientSecret & {
  readonly id: string;
  readonly version: number;
};

/** The lock wait of a second caller ended before the first finished. */
export class McpRegistrationBusyError extends Error {
  constructor() {
    super('another MCP client registration for this issuer is in progress');
    this.name = 'McpRegistrationBusyError';
  }
}

/** What a caller sees while it holds the registration lock of one issuer. */
export type LockedMcpRegistration = {
  /** Read after the lock was taken, so a waiter sees the first caller's row. */
  readonly current: McpClientRegistration | undefined;
  readonly replace: (client: McpClientSecret) => Promise<McpClientRegistration>;
};

const LOCK_NOT_AVAILABLE = '55P03';

/**
 * The shared client registration of one issuer: an installation row only the
 * system context reads. It is never listed by `credential:status`.
 */
@Injectable()
export class McpClientRegistrations {
  constructor(
    @Inject(StoredCredentialRepository)
    private readonly repository: StoredCredentialRepository,
    @Inject(CREDENTIAL_KEY_RING)
    private readonly ring: CredentialKeyRing,
  ) {}

  async find(issuer: string): Promise<McpClientRegistration | undefined> {
    const row = await this.repository.findClientByIssuer(
      canonicalIssuerKey(issuer),
    );

    return row === undefined ? undefined : this.open(row);
  }

  /**
   * Runs `work` under the issuer's advisory lock. A waiter that the lock
   * timeout ends gets {@link McpRegistrationBusyError}: it may read the row
   * the first caller wrote, or fail the login with a retry message.
   */
  async withLock<T>(
    input: { readonly issuer: string; readonly lockTimeoutMs: number },
    work: (locked: LockedMcpRegistration) => Promise<T>,
  ): Promise<T> {
    const issuer = canonicalIssuerKey(input.issuer);

    try {
      return await this.repository.withClientIssuerLock(
        { issuer, lockTimeoutMs: input.lockTimeoutMs },
        async (operations) => {
          const row = await operations.find();

          return work({
            current: row === undefined ? undefined : this.open(row),
            replace: (client) => this.seal(operations, issuer, client),
          });
        },
      );
    } catch (error) {
      if (pgErrorCode(error) === LOCK_NOT_AVAILABLE) {
        throw new McpRegistrationBusyError();
      }

      throw error;
    }
  }

  private async seal(
    operations: ClientRowOperations,
    issuer: string,
    client: McpClientSecret,
  ): Promise<McpClientRegistration> {
    const id = randomUUID();

    const stored = await operations.replace({
      id,
      ...sealPayload(
        this.ring,
        {
          id,
          ownerUserId: null,
          name: null,
          service: 'mcp',
          kind: 'oauth_client',
          resource: null,
          issuer,
        },
        client,
      ),
    });

    return { ...client, id: stored.id, version: stored.version };
  }

  /** Deletes exactly the registration that a failed exchange used. */
  async delete(registration: {
    readonly id: string;
    readonly version: number;
  }): Promise<boolean> {
    return this.repository.deleteById({
      id: registration.id,
      expectedVersion: registration.version,
    });
  }

  /** A row this process cannot open is as good as none: a new registration replaces it. */
  private open(row: StoredCredentialRow): McpClientRegistration | undefined {
    try {
      return {
        ...openMcpClient(this.ring, row, row),
        id: row.id,
        version: row.version,
      };
    } catch (error) {
      if (error instanceof CredentialDecryptError) return undefined;

      throw error;
    }
  }
}
