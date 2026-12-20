import {
  checkResourceAllowed,
  discoverAuthorizationServerMetadata,
  discoverOAuthProtectedResourceMetadata,
  extractWWWAuthenticateParams,
  type AuthorizationServerMetadata,
} from '@modelcontextprotocol/client';

import { z } from 'zod';

import type { McpFetchFunction } from '../egress/mcp-fetch';
import { McpOAuthError, mapOAuthFailure } from './oauth-failure';
import { oauthFetchLike } from './oauth-http';

export type McpDiscoveryInput = {
  readonly serverUrl: string;
  /** An operator entry's `oauth.authorizationServer`: skips the resource metadata (P2). */
  readonly authorizationServer?: string;
  /** The admitted, redirect-free fetch of an `oauth-request`. */
  readonly fetch: McpFetchFunction;
  /**
   * The fetch of the requests to the MCP server, its protected resource
   * metadata included, when they must get another admission than the
   * authorization-server requests; `fetch` otherwise.
   */
  readonly resourceFetch?: McpFetchFunction;
};

export type McpDiscoveryResult = {
  /** The exact `resource` that every request names. */
  readonly resource: string;
  /** The exact issuer string of the metadata, equal to the one that fetched it. */
  readonly issuer: string;
  readonly metadata: AuthorizationServerMetadata;
};

const PROBE_BODY = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' });

/** A discovery failure that no closed reason names stays `discovery_failed`. */
function asDiscoveryFailure(error: unknown): McpOAuthError {
  const reason = mapOAuthFailure(error);

  return new McpOAuthError(
    reason === 'request_failed' ? 'discovery_failed' : reason,
  );
}

function isHttps(value: string): boolean {
  return URL.parse(value)?.protocol === 'https:';
}

const httpsUrl = z.string().refine(isHttps);

/** Every endpoint that the metadata names, and Stead may call or show, uses https. */
const httpsEndpoints = z.looseObject({
  authorization_endpoint: httpsUrl.optional(),
  token_endpoint: httpsUrl.optional(),
  registration_endpoint: httpsUrl.optional(),
  revocation_endpoint: httpsUrl.optional(),
});

const revocationField = z.looseObject({
  revocation_endpoint: z.string().optional(),
});

/**
 * The SDK parses OpenID Connect documents with a schema that drops unknown
 * keys, `revocation_endpoint` among them. The raw document that produced the
 * metadata is the last one fetched, so the field is read back from it.
 */
function withRevocationEndpoint(
  metadata: AuthorizationServerMetadata,
  document: string | undefined,
): AuthorizationServerMetadata {
  if ('revocation_endpoint' in metadata) return metadata;

  let parsed: unknown;

  try {
    parsed = JSON.parse(document ?? '');
  } catch {
    return metadata;
  }

  const revocationEndpoint =
    revocationField.safeParse(parsed).data?.revocation_endpoint;

  return revocationEndpoint === undefined
    ? metadata
    : { ...metadata, revocation_endpoint: revocationEndpoint };
}

/**
 * The `resource_metadata` hint of a 401 challenge (RFC 9728 section 5.1), for
 * a server that does not serve the well-known document. Any other status
 * names no hint. The hint is a URL from server metadata, so
 * it only travels through the admitted fetch.
 */
async function challengeHint(
  serverUrl: string,
  send: McpFetchFunction,
): Promise<URL | undefined> {
  const response = await send(serverUrl, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: PROBE_BODY,
  });

  await response.body?.cancel();

  if (response.status !== 401) return undefined;

  // The SDK reads the header through the standard Response interface.
  return extractWWWAuthenticateParams(
    new Response(null, { headers: Object.fromEntries(response.headers) }),
  ).resourceMetadataUrl;
}

async function readResourceMetadata(input: McpDiscoveryInput) {
  const send = input.resourceFetch ?? input.fetch;
  const fetchFn = oauthFetchLike(send, 'return');

  try {
    return await discoverOAuthProtectedResourceMetadata(
      input.serverUrl,
      {},
      fetchFn,
    );
  } catch (error) {
    if (mapOAuthFailure(error) !== 'request_failed') throw error;

    const hint = await challengeHint(input.serverUrl, send);

    if (hint === undefined) throw error;

    return discoverOAuthProtectedResourceMetadata(
      input.serverUrl,
      { resourceMetadataUrl: hint },
      fetchFn,
    );
  }
}

async function resourceAndServer(
  input: McpDiscoveryInput,
): Promise<{ resource: string; server: string }> {
  if (input.authorizationServer !== undefined) {
    return { resource: input.serverUrl, server: input.authorizationServer };
  }

  const resource = await readResourceMetadata(input);
  const server = resource.authorization_servers?.[0];

  if (
    server === undefined ||
    !checkResourceAllowed({
      requestedResource: input.serverUrl,
      configuredResource: resource.resource,
    })
  ) {
    throw new McpOAuthError(
      server === undefined ? 'discovery_failed' : 'resource_mismatch',
    );
  }

  return { resource: resource.resource, server };
}

const issFlag = z.looseObject({
  authorization_response_iss_parameter_supported: z.boolean().optional(),
});

/** The document that produced the metadata may not carry a non-boolean flag. */
function assertIssFlagIsBoolean(document: string | undefined): void {
  let parsed: unknown;

  try {
    parsed = JSON.parse(document ?? '');
  } catch {
    return;
  }

  if (!issFlag.safeParse(parsed).success) {
    throw new McpOAuthError('invalid_response');
  }
}

/** Shims S1 (exact issuer) and S2 (PKCE list required), and https for every endpoint. */
function assertUsable(metadata: AuthorizationServerMetadata, server: string) {
  if (metadata.issuer !== server) throw new McpOAuthError('issuer_mismatch');

  if (!metadata.code_challenge_methods_supported?.includes('S256')) {
    throw new McpOAuthError('pkce_unsupported');
  }

  if (!httpsEndpoints.safeParse(metadata).success) {
    throw new McpOAuthError('insecure_url');
  }
}

/**
 * Discovers the resource and the authorization server of an OAuth MCP server
 * through the low-level SDK functions (D1). It fails closed: no metadata, no
 * origin fallback, and no SDK `auth()`.
 */
export async function discoverMcpOAuth(
  input: McpDiscoveryInput,
): Promise<McpDiscoveryResult> {
  try {
    const { resource, server } = await resourceAndServer(input);

    if (!isHttps(server)) throw new McpOAuthError('insecure_url');

    // The SDK reads a non-boolean RFC 9207 flag as absent, so the raw
    // document that produced the metadata (the last one fetched) is kept to
    // check the flag as the strict boolean that T17 needs.
    let lastDocument: string | undefined;
    const fetchFn = oauthFetchLike(input.fetch, 'return');

    // S1: the exact string goes in, then an exact comparison below.
    const found = await discoverAuthorizationServerMetadata(server, {
      fetchFn: async (url, init) => {
        const response = await fetchFn(url, init);
        lastDocument = await response.clone().text();

        return response;
      },
      skipIssuerValidation: true,
    });

    if (found === undefined) throw new McpOAuthError('discovery_failed');

    const metadata = withRevocationEndpoint(found, lastDocument);

    assertIssFlagIsBoolean(lastDocument);

    assertUsable(metadata, server);

    return { resource, issuer: metadata.issuer, metadata };
  } catch (error) {
    throw asDiscoveryFailure(error);
  }
}
