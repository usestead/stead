import { randomUUID } from 'node:crypto';

import type { Sql } from 'postgres';

import type { CredentialKeyRing } from '../credential-store/credential-keys';
import type { McpGrantSecret } from '../credential-store/mcp-grants';
import { sealPayload } from '../credential-store/storage/credential-cipher';
import { canonicalGrantKey } from '../credential-store/storage/mcp-grant-key';

/** Inserts a `users` row and returns its id. */
export async function insertUser(sql: Sql, tag: string): Promise<string> {
  const id = randomUUID();

  await sql`INSERT INTO users (id, name, email) VALUES (${id}, ${tag}, ${`${tag}-${id}@test.com`})`;

  return id;
}

/** Runs `work` in a transaction with the identity of `ownerUserId`, as `runAs` does. */
export function asOwner<T>(
  sql: Sql,
  ownerUserId: string,
  work: (tx: Sql) => Promise<T>,
) {
  return sql.begin(async (tx) => {
    await tx`select set_config('app.current_user_id', ${ownerUserId}, true)`;

    return work(tx);
  });
}

/**
 * Stores one owner MCP grant, sealed as the store seals it, through the owner
 * RLS lane only: no test bypasses the policies to create an owner row.
 */
export async function insertOwnerGrant(
  sql: Sql,
  input: {
    readonly ownerUserId: string;
    readonly ring: CredentialKeyRing;
    readonly secret: McpGrantSecret;
    readonly status?: 'active' | 'needs_login';
  },
): Promise<string> {
  const id = randomUUID();
  const key = canonicalGrantKey(input.secret);

  const sealed = sealPayload(
    input.ring,
    {
      id,
      ownerUserId: input.ownerUserId,
      name: null,
      service: 'mcp',
      kind: 'oauth',
      ...key,
    },
    input.secret,
  );

  await asOwner(
    sql,
    input.ownerUserId,
    (tx) =>
      tx`INSERT INTO stored_credentials
           (id, owner_user_id, service, kind, status, key_id, payload_format, payload, resource, issuer, grant_generation)
         VALUES (${id}, ${input.ownerUserId}, 'mcp', 'oauth', ${input.status ?? 'active'}, ${sealed.keyId},
           ${sealed.payloadFormat}, ${sealed.payload}, ${key.resource}, ${key.issuer}, 1)`,
  );

  return id;
}
