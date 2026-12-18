import { createHmac, hkdfSync } from 'node:crypto';

import type { CredentialKeyRing } from '../../credential-store/credential-keys';
import { McpOAuthError } from './oauth-failure';

const DIGEST_INFO = 'stead:mcp-definition-digest';

export type McpServerDefinitionFacts = {
  readonly serverId: string;
  readonly url: string;
  readonly oauth: Readonly<{ scope?: string; authorizationServer?: string }>;
};

/**
 * The keyed digest of a server definition, shared by logins and grant
 * bindings: HMAC-SHA-256 over the server id, the transport, the URL, and the
 * `oauth` settings, under a key derived by HKDF from the first Credential
 * key. A guess at the URL cannot be checked without that key.
 */
export function definitionDigest(
  ring: CredentialKeyRing,
  server: McpServerDefinitionFacts,
): string {
  if (ring.primary === null) throw new McpOAuthError('key_missing');

  const key = Buffer.from(
    hkdfSync('sha256', ring.primary.material, '', DIGEST_INFO, 32),
  );

  return createHmac('sha256', key)
    .update(
      JSON.stringify([
        server.serverId,
        'streamable-http',
        server.url,
        server.oauth.scope ?? null,
        server.oauth.authorizationServer ?? null,
      ]),
    )
    .digest('hex');
}
