import { createHmac, hkdfSync, timingSafeEqual } from 'node:crypto';

import type { CredentialKeyRing } from '../../credential-store/credential-keys';
import type { McpOAuthServerSettings } from '../../instance-config/stead-config';
import { McpOAuthError } from './oauth-failure';

const DIGEST_INFO = 'stead:mcp-definition-digest';

export type McpServerDefinitionFacts = {
  readonly serverId: string;
  /** The entry's configured `type`, such as `streamable-http`. */
  readonly transport: string;
  readonly url: string;
  readonly oauth: McpOAuthServerSettings;
};

function digestUnder(
  material: Buffer,
  server: McpServerDefinitionFacts,
): string {
  const key = Buffer.from(hkdfSync('sha256', material, '', DIGEST_INFO, 32));

  return createHmac('sha256', key)
    .update(
      JSON.stringify([
        server.serverId,
        server.transport,
        server.url,
        server.oauth.scope ?? null,
        server.oauth.authorizationServer ?? null,
      ]),
    )
    .digest('hex');
}

/** A digest and the id of the Credential key that keyed it. */
export type KeyedDefinitionDigest = {
  readonly digest: string;
  readonly keyId: string;
};

/**
 * The keyed digest of a server definition that a login records:
 * HMAC-SHA-256 over the server id, the transport, the URL, and the
 * `oauth` settings, under a key derived by HKDF from the first Credential
 * key. A guess at the URL cannot be checked without that key.
 */
export function keyedDefinitionDigest(
  ring: CredentialKeyRing,
  server: McpServerDefinitionFacts,
): KeyedDefinitionDigest {
  if (ring.primary === null) throw new McpOAuthError('key_missing');

  return {
    digest: digestUnder(ring.primary.material, server),
    keyId: ring.primary.id,
  };
}

/** The digest of an installation login, which holds it in memory only. */
export function definitionDigest(
  ring: CredentialKeyRing,
  server: McpServerDefinitionFacts,
): string {
  return keyedDefinitionDigest(ring, server).digest;
}

/**
 * Whether a stored digest names this definition, checked under the key that
 * its key id names, also when that key is no longer first. A digest whose key
 * is no longer configured never matches.
 */
export function definitionDigestMatches(
  ring: CredentialKeyRing,
  server: McpServerDefinitionFacts,
  stored: KeyedDefinitionDigest,
): boolean {
  const key = ring.byId.get(stored.keyId);

  if (key === undefined) return false;

  const current = Buffer.from(digestUnder(key.material, server), 'hex');
  const expected = Buffer.from(stored.digest, 'hex');

  return (
    current.length === expected.length && timingSafeEqual(current, expected)
  );
}
