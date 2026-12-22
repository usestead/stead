import { randomBytes } from 'node:crypto';

import { parseCredentialKeys } from '../credential-store/credential-keys';
import type { GrantRepositoryFake } from './in-memory-grant-repository';
import { canonicalGrantKey } from '../credential-store/storage/mcp-grant-key';
import type { McpGrantSecret } from '../credential-store/mcp-grants';
import { sealPayload } from '../credential-store/storage/credential-cipher';
import type { StoredCredentialRow } from '../credential-store/storage/stored-credential.repository';

export const GRANT_RESOURCE = 'https://mcp.example/mcp';
export const GRANT_ISSUER = 'https://auth.example';

export const grantRing = parseCredentialKeys([
  randomBytes(32).toString('base64'),
]);

export function grantSecret(
  overrides: Partial<McpGrantSecret> = {},
): McpGrantSecret {
  return {
    accessToken: 'access-token-AAAAAAAAAAAAAAAA',
    refreshToken: 'refresh-token-BBBBBBBBBBBBBBB',
    tokenType: 'Bearer',
    resource: GRANT_RESOURCE,
    issuer: GRANT_ISSUER,
    tokenEndpoint: `${GRANT_ISSUER}/token`,
    clientId: 'client-1',
    tokenEndpointAuthMethod: 'none',
    ...overrides,
  };
}

/** Stores one installation grant, sealed as the real store seals it. */
export async function seedGrant(
  repository: GrantRepositoryFake,
  secret: McpGrantSecret = grantSecret(),
  expiresAt: Date | null = new Date(repository.clock + 3_600_000),
  id = crypto.randomUUID(),
): Promise<StoredCredentialRow> {
  const key = canonicalGrantKey(secret);

  const sealed = sealPayload(
    grantRing,
    {
      id,
      ownerUserId: null,
      name: null,
      service: 'mcp',
      kind: 'oauth',
      ...key,
    },
    secret,
  );

  return repository.insertInstallationGrant({
    id,
    ...key,
    ...sealed,
    expiresAt,
  });
}

/** Stores one grant of `ownerUserId`, sealed as the real store seals an owner row. */
export async function seedOwnerGrant(
  repository: GrantRepositoryFake,
  ownerUserId: string,
  secret: McpGrantSecret = grantSecret(),
  id = crypto.randomUUID(),
): Promise<StoredCredentialRow> {
  const key = canonicalGrantKey(secret);

  const sealed = sealPayload(
    grantRing,
    { id, ownerUserId, name: null, service: 'mcp', kind: 'oauth', ...key },
    secret,
  );

  const row = await repository.insertInstallationGrant({
    id,
    ...key,
    ...sealed,
    expiresAt: new Date(repository.clock + 3_600_000),
  });

  const owned = { ...row, ownerUserId };
  repository.rows.set(id, owned);

  return owned;
}
