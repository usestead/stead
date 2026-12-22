import { randomUUID } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, isNotNull, sql } from 'drizzle-orm';
import { PostgresJsDatabase } from 'drizzle-orm/postgres-js';

import {
  mcpOwnerServerLists,
  mcpOwnerServers,
  storedCredentials,
  type McpOwnerServerAuthMode,
  type McpOwnerServerRow,
} from '../../db/schema';
import { pgErrorCode } from '../../db/pg-error';
import type { CredentialKeyRing } from '../credential-keys';
import { CREDENTIAL_KEY_RING } from '../keys/credential-key-ring';
import {
  CredentialDecryptError,
  openMcpHeader,
  sealPayload,
  type McpHeaderSecret,
} from './credential-cipher';
import { inLane, type Transaction } from './credential-lane';

const UNIQUE_VIOLATION = '23505';

/** A declaration as the owner saves it; `header` holds the value only when the owner sends one. */
export type OwnerServerInput = {
  readonly name: string;
  readonly url: string;
  readonly mode: McpOwnerServerAuthMode;
  readonly header?: {
    readonly name: string;
    readonly value?: string;
  };
};

/** Why a save stored nothing: a name the owner already uses, or a header with no value to keep. */
export type OwnerServerSaveFailure =
  | 'name_taken'
  | 'header_value_required'
  | 'key_missing'
  | 'not_found';

/** The saved row, or why nothing was stored. */
export type OwnerServerSaved =
  | { readonly row: McpOwnerServerRow }
  | { readonly failure: OwnerServerSaveFailure };

type HeaderRow = typeof storedCredentials.$inferSelect;

/** One declaration as a Run attempt starts it: a `header` one with its value, or none when it cannot be opened. */
export type OwnerServerRuntimeEntry = {
  readonly name: string;
  readonly url: string;
} & (
  | { readonly mode: 'none' | 'oauth' }
  | { readonly mode: 'header'; readonly header: McpHeaderSecret | undefined }
);

/** The declarations of one owner, and what a client set of them is keyed by. */
export type OwnerServerRuntimeView = {
  /**
   * The declaration generation and the header rows the declarations
   * reference: a purge changes no generation, so the rows count too.
   */
  readonly revision: string;
  readonly servers: ReadonlyArray<OwnerServerRuntimeEntry>;
};

class SaveRefused extends Error {
  constructor(readonly reason: OwnerServerSaveFailure) {
    super(reason);
  }
}

function originOf(url: string): string {
  return new URL(url).origin;
}

/** Raises the declaration generation of the owner (D9), creating it at 1. */
async function raiseGeneration(tx: Transaction, ownerUserId: string) {
  await tx
    .insert(mcpOwnerServerLists)
    .values({ ownerUserId, generation: 1 })
    .onConflictDoUpdate({
      target: mcpOwnerServerLists.ownerUserId,
      set: { generation: sql`${mcpOwnerServerLists.generation} + 1` },
    });
}

/** The declaration of the owner with this id, locked for the update; another owner's id finds none. */
async function lockedDeclaration(
  tx: Transaction,
  ownerUserId: string,
  id: string,
): Promise<McpOwnerServerRow> {
  const [current] = await tx
    .select()
    .from(mcpOwnerServers)
    .where(
      and(
        eq(mcpOwnerServers.ownerUserId, ownerUserId),
        eq(mcpOwnerServers.id, id),
      ),
    )
    .for('update');

  if (current === undefined) throw new SaveRefused('not_found');

  return current;
}

/**
 * The grant key that another `oauth` declaration of the same URL logged in
 * with: the declarations share that grant, so a new one shows its state.
 */
async function recordedKey(
  tx: Transaction,
  ownerUserId: string,
  input: OwnerServerInput,
): Promise<Pick<McpOwnerServerRow, 'resource' | 'issuer'>> {
  if (input.mode !== 'oauth') return { resource: null, issuer: null };

  const [sibling] = await tx
    .select({
      resource: mcpOwnerServers.resource,
      issuer: mcpOwnerServers.issuer,
    })
    .from(mcpOwnerServers)
    .where(
      and(
        eq(mcpOwnerServers.ownerUserId, ownerUserId),
        eq(mcpOwnerServers.url, input.url),
        isNotNull(mcpOwnerServers.resource),
      ),
    )
    .limit(1);

  return sibling ?? { resource: null, issuer: null };
}

/**
 * The declarations of owner-declared servers and their header values
 * (add-owner-mcp-oauth D4, D9, D10). Every method runs on the lane of the
 * owner it names, so row-level security keeps another owner's rows out (T8,
 * T19). A header value is sealed with the origin of its URL as `resource`,
 * so a row moved to another origin fails to decrypt; no method returns it.
 */
@Injectable()
export class OwnerMcpServers {
  constructor(
    @Inject('DB_DEV')
    private readonly db: PostgresJsDatabase,
    @Inject(CREDENTIAL_KEY_RING)
    private readonly ring: CredentialKeyRing,
  ) {}

  list(ownerUserId: string): Promise<ReadonlyArray<McpOwnerServerRow>> {
    return inLane(this.db, { ownerUserId }, (tx) =>
      tx
        .select()
        .from(mcpOwnerServers)
        .where(eq(mcpOwnerServers.ownerUserId, ownerUserId))
        .orderBy(asc(mcpOwnerServers.createdAt), asc(mcpOwnerServers.id)),
    );
  }

  /**
   * The declarations of the owner for a Run attempt, read in one transaction
   * on the owner lane. A header value opens only with the origin of its
   * declaration; a value the purge removed, or one moved to another origin,
   * reads as missing.
   */
  runtimeView(ownerUserId: string): Promise<OwnerServerRuntimeView> {
    return inLane(this.db, { ownerUserId }, async (tx) => {
      const [list] = await tx
        .select({ generation: mcpOwnerServerLists.generation })
        .from(mcpOwnerServerLists)
        .where(eq(mcpOwnerServerLists.ownerUserId, ownerUserId));

      const rows = await tx
        .select({ server: mcpOwnerServers, header: storedCredentials })
        .from(mcpOwnerServers)
        .leftJoin(
          storedCredentials,
          and(
            eq(storedCredentials.id, mcpOwnerServers.headerCredentialId),
            eq(storedCredentials.kind, 'header'),
          ),
        )
        .where(eq(mcpOwnerServers.ownerUserId, ownerUserId))
        .orderBy(asc(mcpOwnerServers.createdAt), asc(mcpOwnerServers.id));

      const headerIds = rows.map(({ server }) => server.headerCredentialId);

      return {
        revision: `${list?.generation ?? 0}|${headerIds.join(',')}`,
        servers: rows.map(({ server, header }) =>
          server.authMode === 'header'
            ? {
                name: server.name,
                url: server.url,
                mode: 'header',
                header: header === null ? undefined : this.open(server, header),
              }
            : { name: server.name, url: server.url, mode: server.authMode },
        ),
      };
    });
  }

  /** Stores a new declaration, with its header row when the mode is `header`. */
  create(
    ownerUserId: string,
    input: OwnerServerInput,
  ): Promise<OwnerServerSaved> {
    return this.write(ownerUserId, async (tx) => {
      const headerId = await this.headerRow(tx, ownerUserId, input, undefined);

      const [row] = await tx
        .insert(mcpOwnerServers)
        .values({
          ownerUserId,
          name: input.name,
          url: input.url,
          authMode: input.mode,
          headerName: input.header?.name ?? null,
          headerCredentialId: headerId,
          ...(await recordedKey(tx, ownerUserId, input)),
        })
        .returning();

      return row;
    });
  }

  /**
   * Replaces a declaration. A header value without a new one stays only
   * when the mode stays `header`, the header name and the origin stay, and
   * the purge has not removed it; otherwise the update needs a new value.
   */
  update(
    ownerUserId: string,
    id: string,
    input: OwnerServerInput,
  ): Promise<OwnerServerSaved> {
    return this.write(ownerUserId, async (tx) => {
      const current = await lockedDeclaration(tx, ownerUserId, id);
      const headerId = await this.headerRow(tx, ownerUserId, input, current);

      // The recorded grant key belongs to the URL it logged in with.
      const keepsKey =
        input.mode === 'oauth' &&
        current.url === input.url &&
        current.resource !== null;

      const [row] = await tx
        .update(mcpOwnerServers)
        .set({
          name: input.name,
          url: input.url,
          authMode: input.mode,
          headerName: input.header?.name ?? null,
          headerCredentialId: headerId,
          ...(!keepsKey && (await recordedKey(tx, ownerUserId, input))),
          updatedAt: sql`now()`,
        })
        .where(eq(mcpOwnerServers.id, id))
        .returning();

      if (
        current.headerCredentialId !== null &&
        current.headerCredentialId !== headerId
      ) {
        await this.deleteHeader(tx, current.headerCredentialId);
      }

      return row;
    });
  }

  /** Deletes a declaration and its header row; a grant stays, because another declaration can use it. */
  async delete(ownerUserId: string, id: string): Promise<boolean> {
    return inLane(this.db, { ownerUserId }, async (tx) => {
      const [deleted] = await tx
        .delete(mcpOwnerServers)
        .where(
          and(
            eq(mcpOwnerServers.ownerUserId, ownerUserId),
            eq(mcpOwnerServers.id, id),
          ),
        )
        .returning({ headerId: mcpOwnerServers.headerCredentialId });

      if (deleted === undefined) return false;

      if (deleted.headerId !== null) {
        await this.deleteHeader(tx, deleted.headerId);
      }

      await raiseGeneration(tx, ownerUserId);

      return true;
    });
  }

  private async write(
    ownerUserId: string,
    work: (tx: Transaction) => Promise<McpOwnerServerRow | undefined>,
  ): Promise<OwnerServerSaved> {
    try {
      return await inLane(this.db, { ownerUserId }, async (tx) => {
        const row = await work(tx);

        if (row === undefined) throw new SaveRefused('not_found');

        await raiseGeneration(tx, ownerUserId);

        return { row };
      });
    } catch (error) {
      if (error instanceof SaveRefused) return { failure: error.reason };

      if (pgErrorCode(error) === UNIQUE_VIOLATION) {
        return { failure: 'name_taken' };
      }

      throw error;
    }
  }

  /** The header row the saved declaration references: a new one, the kept one, or none. */
  private async headerRow(
    tx: Transaction,
    ownerUserId: string,
    input: OwnerServerInput,
    current: McpOwnerServerRow | undefined,
  ): Promise<string | null> {
    if (input.mode !== 'header' || input.header === undefined) return null;

    const { name, value } = input.header;

    if (value !== undefined) {
      return this.insertHeader(tx, ownerUserId, input.url, { name, value });
    }

    const keeps =
      current?.authMode === 'header' &&
      current.headerCredentialId !== null &&
      current.headerName === name &&
      originOf(current.url) === originOf(input.url);

    if (!keeps) throw new SaveRefused('header_value_required');

    return current.headerCredentialId;
  }

  private async insertHeader(
    tx: Transaction,
    ownerUserId: string,
    url: string,
    secret: McpHeaderSecret,
  ): Promise<string> {
    // An installation with no Credential key cannot seal a value (L3).
    if (this.ring.primary === null) throw new SaveRefused('key_missing');

    const id = randomUUID();
    const resource = originOf(url);

    const sealed = sealPayload(
      this.ring,
      {
        id,
        ownerUserId,
        name: null,
        service: 'mcp',
        kind: 'header',
        resource,
        issuer: null,
      },
      secret,
    );

    await tx.insert(storedCredentials).values({
      id,
      ownerUserId,
      name: null,
      service: 'mcp',
      kind: 'header',
      resource,
      issuer: null,
      ...sealed,
    });

    return id;
  }

  private open(
    server: McpOwnerServerRow,
    header: HeaderRow,
  ): McpHeaderSecret | undefined {
    try {
      // The origin of the declaration, not of the row: a moved row fails here.
      return openMcpHeader(
        this.ring,
        { ...header, resource: originOf(server.url) },
        header,
      );
    } catch (error) {
      if (error instanceof CredentialDecryptError) return undefined;

      throw error;
    }
  }

  private async deleteHeader(tx: Transaction, id: string): Promise<void> {
    await tx
      .delete(storedCredentials)
      .where(
        and(eq(storedCredentials.id, id), eq(storedCredentials.kind, 'header')),
      );
  }
}
