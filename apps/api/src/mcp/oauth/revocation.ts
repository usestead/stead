import { z } from 'zod';
import type { AuthorizationServerMetadata } from '@modelcontextprotocol/client';

import type { TokenEndpointAuthMethod } from '../../credential-store/mcp-client-registrations';
import type { McpFetchFunction } from '../egress/mcp-fetch';
import { oauthFetchLike } from './oauth-http';

/** The OpenID variant of the SDK metadata type does not list this RFC 8414 field. */
const revocationEndpoint = z.looseObject({
  revocation_endpoint: z.string().optional(),
});

export type RevocationClient = {
  readonly clientId: string;
  readonly clientSecret?: string;
  readonly tokenEndpointAuthMethod: TokenEndpointAuthMethod;
};

/** `application/x-www-form-urlencoded` of one value, as RFC 6749 section 2.3.1 asks of a Basic id and secret. */
const formEncoded = (value: string) =>
  new URLSearchParams({ v: value }).toString().slice(2);

/** The `Authorization` value of `client_secret_basic`: the encoded id and secret, joined, then base64. */
export function basicAuthorization(clientId: string, secret: string): string {
  return `Basic ${btoa(`${formEncoded(clientId)}:${formEncoded(secret)}`)}`;
}

/** The form and headers of the request: a basic secret goes in the header only. */
function revocationRequest(client: RevocationClient, refreshToken: string) {
  const body = new URLSearchParams({
    token: refreshToken,
    token_type_hint: 'refresh_token',
  });

  const headers = new Headers({
    'content-type': 'application/x-www-form-urlencoded',
  });

  if (
    client.tokenEndpointAuthMethod === 'client_secret_basic' &&
    client.clientSecret !== undefined
  ) {
    headers.set(
      'authorization',
      basicAuthorization(client.clientId, client.clientSecret),
    );

    return { body: body.toString(), headers };
  }

  body.set('client_id', client.clientId);

  if (
    client.tokenEndpointAuthMethod === 'client_secret_post' &&
    client.clientSecret !== undefined
  ) {
    body.set('client_secret', client.clientSecret);
  }

  return { body: body.toString(), headers };
}

/**
 * Shim S6: one RFC 7009 request for a refresh token. It is best effort and
 * never throws or reports why it failed: a failure only means the token is
 * not confirmed revoked. A redirect, an error status, and a refused address
 * all end as `failed`.
 */
export async function revokeRefreshToken(input: {
  readonly metadata: AuthorizationServerMetadata;
  readonly refreshToken: string;
  readonly client: RevocationClient;
  readonly fetch: McpFetchFunction;
}): Promise<'confirmed' | 'failed' | 'not_listed'> {
  const listed = revocationEndpoint.safeParse(input.metadata);
  const endpoint = listed.success ? listed.data.revocation_endpoint : undefined;

  if (endpoint === undefined) return 'not_listed';

  try {
    const { body, headers } = revocationRequest(
      input.client,
      input.refreshToken,
    );

    const response = await oauthFetchLike(input.fetch, 'refuse')(endpoint, {
      method: 'POST',
      headers,
      body,
    });

    return response.ok ? 'confirmed' : 'failed';
  } catch {
    return 'failed';
  }
}
