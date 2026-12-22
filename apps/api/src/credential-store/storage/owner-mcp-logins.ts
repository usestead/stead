import type { AuthorizationServerMetadata } from '@modelcontextprotocol/client';
import { createHash, randomUUID } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, isNull, lte, sql } from 'drizzle-orm';
import { PostgresJsDatabase } from 'drizzle-orm/postgres-js';

import {
  mcpGrantBindings,
  mcpOAuthLogins,
  mcpOwnerServers,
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
import { stillHolds, type McpGrantFence } from './mcp-grants';
import { grantReplacement } from './grant-replacement';

const UNIQUE_VIOLATION = '23505';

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
    /** Picks the earlier bindings of the same entry under another key, or of a removed key. */
    readonly supersede?: SupersededPick;
  };
  /** The declaration whose login this is: the write records its grant key. */
  readonly declaration?: { readonly name: string; readonly url: string };
};

/**
 * Picks, from the bindings of one target and grant key, the ids of those that
 * a new binding replaces. It reads the rows inside the write transaction.
 */
export type SupersededPick = (
  rows: ReadonlyArray<McpGrantBindingRow>,
) => ReadonlyArray<string>;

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

/** A binding to write: its target, entry, canonical grant key, and digest. */
type BindingWrite = BindingTarget & {
  readonly serverName: string;
  readonly resource: string;
  readonly issuer: string;
  readonly digest: StoredDigest;
};

/**
 * Writes a binding and deletes the earlier ones that `supersede` picks; an
 * equal binding stays. The caller holds the update lock on the grant of the
 * key, so a concurrent confirmation or completion of the same key waits, and
 * the rows read here include what the last one wrote (N27).
 */
export async function replaceBinding(
  tx: Transaction,
  ownerUserId: string,
  binding: BindingWrite,
  supersede: SupersededPick,
): Promise<void> {
  const rows = await tx
    .select()
    .from(mcpGrantBindings)
    .where(
      and(
        eq(mcpGrantBindings.ownerUserId, ownerUserId),
        eq(mcpGrantBindings.machine, binding.machine),
        eq(mcpGrantBindings.rootPath, binding.rootPath),
        eq(mcpGrantBindings.resource, binding.resource),
        eq(mcpGrantBindings.issuer, binding.issuer),
      ),
    );

  const superseded = supersede(rows);

  if (superseded.length > 0) {
    await tx
      .delete(mcpGrantBindings)
      .where(
        and(
          eq(mcpGrantBindings.ownerUserId, ownerUserId),
          inArray(mcpGrantBindings.id, [...superseded]),
        ),
      );
  }

  const { digest, ...entry } = binding;

  await tx
    .insert(mcpGrantBindings)
    .values({
      ownerUserId,
      ...entry,
      definitionDigest: digest.digest,
      digestKeyId: digest.keyId,
    })
    .onConflictDoNothing();
}

/**
 * Records the grant key of a login on every `oauth` declaration of its URL,
 * because they share the grant. It returns whether the declaration that the
 * login started from still has that name and URL.
 */
async function recordGrantKey(
  tx: Transaction,
  ownerUserId: string,
  declaration: { readonly name: string; readonly url: string },
  key: { readonly resource: string; readonly issuer: string },
): Promise<boolean> {
  const recorded = await tx
    .update(mcpOwnerServers)
    .set({ resource: key.resource, issuer: key.issuer })
    .where(
      and(
        eq(mcpOwnerServers.ownerUserId, ownerUserId),
        eq(mcpOwnerServers.authMode, 'oauth'),
        eq(mcpOwnerServers.url, declaration.url),
      ),
    )
    .returning({ name: mcpOwnerServers.name });

  return recorded.some(({ name }) => name === declaration.name);
}

/** Writes what the login was for: the binding of a Workspace entry, or the grant key of a declaration. */
async function recordLoginTarget(
  tx: Transaction,
  ownerUserId: string,
  input: OwnerLoginFinish,
): Promise<void> {
  const key = canonicalGrantKey(input.grant);

  if (input.binding !== undefined) {
    const { supersede = () => [], ...binding } = input.binding;

    await replaceBinding(tx, ownerUserId, { ...binding, ...key }, supersede);
  }

  if (
    input.declaration !== undefined &&
    !(await recordGrantKey(tx, ownerUserId, input.declaration, key))
  ) {
    throw new FinishConflict();
  }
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
   * login or the grant key of a declaration. It writes nothing when the login
   * row is gone, because a disconnect deleted it, or when the grant or the
   * declaration changed.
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

        await recordLoginTarget(tx, ownerUserId, input);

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

    if (!stillHolds(current, input.fence)) return undefined;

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
        .set(grantReplacement({ ...sealed, expiresAt: input.expiresAt }))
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

/** Rolls the final write back when the grant of the key, or the declaration, changed since the start. */
class FinishConflict extends Error {
  constructor() {
    super('the grant or the declaration changed during the login');
  }
}
