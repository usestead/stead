import type { AuthorizationServerMetadata } from '@modelcontextprotocol/client';
import { createHash, randomUUID } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';
import { and, eq, isNull, lte, sql } from 'drizzle-orm';
import { PostgresJsDatabase } from 'drizzle-orm/postgres-js';

import {
  mcpGrantBindings,
  mcpOAuthLogins,
  storedCredentials,
  type McpGrantBindingRow,
  type McpLoginClientSource,
  type McpOAuthLoginRow,
} from '../../db/schema';
import { pgErrorCode } from '../../db/pg-error';
import type { CredentialKeyRing } from '../credential-keys';
import { CREDENTIAL_KEY_RING } from '../keys/credential-key-ring';
import {
  CredentialDecryptError,
  openLoginVerifier,
  openMcpGrant,
  PAYLOAD_FORMAT,
  sealLoginVerifier,
  sealPayload,
  type McpGrantSecret,
  type SealedPayload,
} from './credential-cipher';
import { inLane, type Transaction } from './credential-lane';
import { canonicalGrantKey } from './mcp-grant-key';
import type { McpGrantFence } from './mcp-grants';

const UNIQUE_VIOLATION = '23505';

/** The lifetime of an owner login, as of an installation login. */
export const OWNER_LOGIN_LIFETIME_MS = 10 * 60 * 1000;

/** The Machine and root path of a Workspace login, the target of its binding. */
export type BindingTarget = {
  readonly machine: string;
  readonly rootPath: string;
};

/** A definition digest and the id of the Credential key that keyed it. */
export type StoredDigest = {
  readonly digest: string;
  readonly keyId: string;
};

/** The client a login uses, as the completion rebuilds it. */
export type OwnerLoginClient = {
  readonly source: McpLoginClientSource;
  readonly clientId: string;
  readonly redirectUri: string;
  readonly tokenEndpointAuthMethod: string;
  readonly registration?: { readonly id: string; readonly version: number };
};

export type OwnerLoginStart = {
  readonly ownerUserId: string;
  /** The clear `state`: only its hash is stored. */
  readonly state: string;
  readonly serverName: string;
  /** The exact resource that discovery named. */
  readonly resource: string;
  readonly issuer: string;
  readonly issuerMetadata: AuthorizationServerMetadata;
  readonly client: OwnerLoginClient;
  readonly codeVerifier: string;
  readonly digest: StoredDigest;
  readonly target?: BindingTarget;
  readonly chatId?: string;
  readonly expiresAt: Date;
};

/** A login this completion claimed: no other completion can claim it again. */
export type ClaimedOwnerLogin = {
  readonly id: string;
  readonly serverName: string;
  readonly resource: string;
  readonly issuer: string;
  readonly issuerMetadata: unknown;
  readonly client: OwnerLoginClient;
  /** Undefined when the key that sealed it is gone: the login cannot complete. */
  readonly codeVerifier: string | undefined;
  readonly digest: StoredDigest;
  readonly fence: McpGrantFence;
  readonly target?: BindingTarget;
  readonly chatId?: string;
  readonly expiresAt: Date;
};

export type OwnerLoginFinish = {
  readonly loginId: string;
  readonly grant: McpGrantSecret;
  readonly expiresAt: Date | null;
  readonly fence: McpGrantFence;
  /** The binding a Workspace login writes with its grant. */
  readonly binding?: BindingTarget & {
    readonly serverName: string;
    readonly digest: StoredDigest;
  };
};

/** Why a final write stored nothing: its login row is gone, or the grant changed. */
export type OwnerLoginFinishFailure = 'login_gone' | 'store_conflict';

export function hashLoginState(state: string): string {
  return createHash('sha256').update(state, 'utf8').digest('hex');
}

const ownerGrantOf = (
  ownerUserId: string,
  key: { readonly resource: string; readonly issuer: string },
) =>
  and(
    eq(storedCredentials.service, 'mcp'),
    eq(storedCredentials.kind, 'oauth'),
    eq(storedCredentials.ownerUserId, ownerUserId),
    eq(storedCredentials.resource, key.resource),
    eq(storedCredentials.issuer, key.issuer),
  );

async function grantFence(
  tx: Transaction,
  ownerUserId: string,
  key: { readonly resource: string; readonly issuer: string },
  lock: boolean,
) {
  const query = tx
    .select()
    .from(storedCredentials)
    .where(ownerGrantOf(ownerUserId, key))
    .limit(1);

  const [row] = lock ? await query.for('update') : await query;

  return row;
}

function clientOf(row: McpOAuthLoginRow): OwnerLoginClient {
  return {
    source: row.clientSource,
    clientId: row.clientId,
    redirectUri: row.redirectUri,
    tokenEndpointAuthMethod: row.tokenEndpointAuthMethod,
    ...(row.registrationId !== null &&
      row.registrationVersion !== null && {
        registration: {
          id: row.registrationId,
          version: row.registrationVersion,
        },
      }),
  };
}

type GrantRow = typeof storedCredentials.$inferSelect;

/** Whether the grant of the key is still the one the login found at its start. */
function fenceHolds(
  current: GrantRow | undefined,
  fence: McpGrantFence,
): boolean {
  if (current === undefined || fence === null) {
    return current === undefined && fence === null;
  }

  return (
    current.id === fence.id &&
    (current.grantGeneration ?? 0) === fence.generation
  );
}

/** A login replaces the grant: a new generation, active again, no refresh in flight. */
function replacedGrant(sealed: SealedPayload, expiresAt: Date | null) {
  return {
    ...sealed,
    expiresAt,
    status: 'active' as const,
    grantGeneration: sql`${storedCredentials.grantGeneration} + 1`,
    version: sql`${storedCredentials.version} + 1`,
    refreshOwner: null,
    refreshLeaseUntil: null,
    exchangeVersion: null,
    exchangeStartedAt: null,
    updatedAt: sql`now()`,
  };
}

function loginRow(
  id: string,
  input: OwnerLoginStart,
  sealed: SealedPayload,
  grant: GrantRow | undefined,
): typeof mcpOAuthLogins.$inferInsert {
  return {
    id,
    ownerUserId: input.ownerUserId,
    stateHash: hashLoginState(input.state),
    serverName: input.serverName,
    resource: input.resource,
    resourceKey: canonicalGrantKey(input).resource,
    issuer: input.issuer,
    issuerMetadata: input.issuerMetadata,
    redirectUri: input.client.redirectUri,
    clientSource: input.client.source,
    clientId: input.client.clientId,
    tokenEndpointAuthMethod: input.client.tokenEndpointAuthMethod,
    registrationId: input.client.registration?.id ?? null,
    registrationVersion: input.client.registration?.version ?? null,
    verifierKeyId: sealed.keyId,
    verifier: sealed.payload,
    definitionDigest: input.digest.digest,
    digestKeyId: input.digest.keyId,
    grantId: grant?.id ?? null,
    grantGeneration: grant === undefined ? null : (grant.grantGeneration ?? 0),
    machine: input.target?.machine ?? null,
    rootPath: input.target?.rootPath ?? null,
    chatId: input.chatId ?? null,
    expiresAt: input.expiresAt,
  };
}

/** The binding a Workspace login writes with its grant; an equal binding stays. */
async function insertBinding(
  tx: Transaction,
  ownerUserId: string,
  grant: McpGrantSecret,
  binding: NonNullable<OwnerLoginFinish['binding']>,
): Promise<void> {
  await tx
    .insert(mcpGrantBindings)
    .values({
      ownerUserId,
      machine: binding.machine,
      rootPath: binding.rootPath,
      serverName: binding.serverName,
      ...canonicalGrantKey(grant),
      definitionDigest: binding.digest.digest,
      digestKeyId: binding.digest.keyId,
    })
    .onConflictDoNothing();
}

/**
 * The pending owner logins of MCP servers and the final write of their grant
 * and binding. Every method runs on the lane of the owner it names, so
 * row-level security, not a `where` clause, keeps another owner's rows out
 * (T8). A disconnect and a completion both delete a login row before they
 * touch the grant, so one waits for the other (C1).
 */
@Injectable()
export class OwnerMcpLogins {
  constructor(
    @Inject('DB_DEV')
    private readonly db: PostgresJsDatabase,
    @Inject(CREDENTIAL_KEY_RING)
    private readonly ring: CredentialKeyRing,
  ) {}

  /** One binding of the owner: another owner's id finds nothing. */
  async binding(
    ownerUserId: string,
    id: string,
  ): Promise<McpGrantBindingRow | undefined> {
    const [row] = await inLane(this.db, { ownerUserId }, (tx) =>
      tx
        .select()
        .from(mcpGrantBindings)
        .where(
          and(
            eq(mcpGrantBindings.ownerUserId, ownerUserId),
            eq(mcpGrantBindings.id, id),
          ),
        )
        .limit(1),
    );

    return row;
  }

  /** The grant of the key now, for a login to record at its start. */
  async fence(
    ownerUserId: string,
    key: { readonly resource: string; readonly issuer: string },
  ): Promise<McpGrantFence> {
    return inLane(this.db, { ownerUserId }, async (tx) => {
      const row = await grantFence(
        tx,
        ownerUserId,
        canonicalGrantKey(key),
        false,
      );

      return row === undefined
        ? null
        : { id: row.id, generation: row.grantGeneration ?? 0 };
    });
  }

  /** The scope of the last `insufficient_scope` challenge of the owner grant of the key. */
  async challengeScope(
    ownerUserId: string,
    key: { readonly resource: string; readonly issuer: string },
  ): Promise<string | undefined> {
    const row = await inLane(this.db, { ownerUserId }, (tx) =>
      grantFence(tx, ownerUserId, canonicalGrantKey(key), false),
    );

    if (row === undefined) return undefined;

    try {
      return openMcpGrant(this.ring, row, row).challengeScope;
    } catch (error) {
      if (error instanceof CredentialDecryptError) return undefined;

      throw error;
    }
  }

  /**
   * Stores a login before its URL is shown, with the grant of its key now.
   * It first deletes the expired logins of the owner.
   */
  async start(input: OwnerLoginStart): Promise<void> {
    const { ownerUserId } = input;
    const id = randomUUID();

    const sealed = sealLoginVerifier(
      this.ring,
      { loginId: id, ownerUserId },
      input.codeVerifier,
    );

    await inLane(this.db, { ownerUserId }, async (tx) => {
      await tx
        .delete(mcpOAuthLogins)
        .where(
          and(
            eq(mcpOAuthLogins.ownerUserId, ownerUserId),
            lte(mcpOAuthLogins.expiresAt, sql`now()`),
          ),
        );

      const grant = await grantFence(
        tx,
        ownerUserId,
        canonicalGrantKey(input),
        false,
      );

      await tx
        .insert(mcpOAuthLogins)
        .values(loginRow(id, input, sealed, grant));
    });
  }

  /**
   * Claims the unclaimed login of this `state` in one statement, so a second
   * completion finds nothing and sends no code. Another owner's `state`
   * finds nothing.
   */
  async claim(
    ownerUserId: string,
    state: string,
  ): Promise<ClaimedOwnerLogin | undefined> {
    const [row] = await inLane(this.db, { ownerUserId }, (tx) =>
      tx
        .update(mcpOAuthLogins)
        .set({ claimedAt: sql`now()` })
        .where(
          and(
            eq(mcpOAuthLogins.ownerUserId, ownerUserId),
            eq(mcpOAuthLogins.stateHash, hashLoginState(state)),
            isNull(mcpOAuthLogins.claimedAt),
          ),
        )
        .returning(),
    );

    return row === undefined ? undefined : this.claimed(row);
  }

  /** Deletes a claimed login that failed before its final write. */
  async discard(ownerUserId: string, loginId: string): Promise<void> {
    await inLane(this.db, { ownerUserId }, (tx) =>
      tx.delete(mcpOAuthLogins).where(eq(mcpOAuthLogins.id, loginId)),
    );
  }

  /**
   * The final write of a completion, in one transaction: it deletes the
   * login row, checks that the grant of the key is still the one the login
   * recorded, writes the grant, and writes the binding of a Workspace
   * login. It writes nothing when the login row is gone, because a
   * disconnect deleted it, or when the grant changed.
   */
  async finish(
    ownerUserId: string,
    input: OwnerLoginFinish,
  ): Promise<{ readonly grantId: string } | OwnerLoginFinishFailure> {
    try {
      return await inLane(this.db, { ownerUserId }, async (tx) => {
        const deleted = await tx
          .delete(mcpOAuthLogins)
          .where(eq(mcpOAuthLogins.id, input.loginId))
          .returning({ id: mcpOAuthLogins.id });

        if (deleted.length === 0) return 'login_gone' as const;

        const grantId = await this.writeGrant(tx, ownerUserId, input);

        if (grantId === undefined) throw new FinishConflict();

        if (input.binding !== undefined) {
          await insertBinding(tx, ownerUserId, input.grant, input.binding);
        }

        return { grantId };
      });
    } catch (error) {
      if (
        error instanceof FinishConflict ||
        pgErrorCode(error) === UNIQUE_VIOLATION
      ) {
        return 'store_conflict';
      }

      throw error;
    }
  }

  private async writeGrant(
    tx: Transaction,
    ownerUserId: string,
    input: OwnerLoginFinish,
  ): Promise<string | undefined> {
    const key = canonicalGrantKey(input.grant);
    const current = await grantFence(tx, ownerUserId, key, true);

    if (!fenceHolds(current, input.fence)) return undefined;

    const id = current?.id ?? randomUUID();

    const sealed = sealPayload(
      this.ring,
      { id, ownerUserId, name: null, service: 'mcp', kind: 'oauth', ...key },
      input.grant,
    );

    if (current === undefined) {
      await tx.insert(storedCredentials).values({
        id,
        ownerUserId,
        name: null,
        service: 'mcp',
        kind: 'oauth',
        ...key,
        grantGeneration: 1,
        ...sealed,
        expiresAt: input.expiresAt,
      });
    } else {
      await tx
        .update(storedCredentials)
        .set(replacedGrant(sealed, input.expiresAt))
        .where(eq(storedCredentials.id, id));
    }

    return id;
  }

  private claimed(row: McpOAuthLoginRow): ClaimedOwnerLogin {
    let codeVerifier: string | undefined;

    try {
      codeVerifier = openLoginVerifier(
        this.ring,
        { loginId: row.id, ownerUserId: row.ownerUserId },
        {
          keyId: row.verifierKeyId,
          payloadFormat: PAYLOAD_FORMAT,
          payload: row.verifier,
        },
      );
    } catch (error) {
      if (!(error instanceof CredentialDecryptError)) throw error;
    }

    return {
      id: row.id,
      serverName: row.serverName,
      resource: row.resource,
      issuer: row.issuer,
      issuerMetadata: row.issuerMetadata,
      client: clientOf(row),
      codeVerifier,
      digest: { digest: row.definitionDigest, keyId: row.digestKeyId },
      fence:
        row.grantId === null || row.grantGeneration === null
          ? null
          : { id: row.grantId, generation: row.grantGeneration },
      ...(row.machine !== null &&
        row.rootPath !== null && {
          target: { machine: row.machine, rootPath: row.rootPath },
        }),
      ...(row.chatId !== null && { chatId: row.chatId }),
      expiresAt: row.expiresAt,
    };
  }
}

/** Rolls the final write back when the grant of the key changed since the start. */
class FinishConflict extends Error {
  constructor() {
    super('the grant of the key changed during the login');
  }
}
