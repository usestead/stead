import {
  InsecureTokenEndpointError,
  OAuthError,
  refreshAuthorization,
  type OAuthTokens,
} from '@modelcontextprotocol/client';

import type {
  GrantExchange,
  McpGrantSecret,
} from '../../credential-store/mcp-grants';
import {
  McpEgressError,
  McpNotSentError,
  type McpFetchFunction,
} from '../egress/mcp-fetch';
import { oauthFetchLike } from './oauth-http';
import type { RevocationClient } from './revocation';

export type McpGrantExchangeDeps = {
  /** The admitted, redirect-free fetch of an `oauth-request` for this grant. */
  readonly fetch: (grant: McpGrantSecret) => McpFetchFunction;
  /** The recorded client's credentials. A lookup failure sends nothing. */
  readonly client: (grant: McpGrantSecret) => Promise<RevocationClient>;
  /** Adds a received secret to the protected values before it is stored. */
  readonly protect: (value: string) => void;
  readonly now: () => number;
};

/** Answers after which the refresh token no longer works, as the server says. */
const PERMANENT_CODES = new Set([
  'invalid_grant',
  'invalid_client',
  'unauthorized_client',
]);

/**
 * Whether a failure happened before any byte of the request left. Only these
 * are safe to try again: a redirect answer, a timeout, a 5xx and an
 * unreadable answer all follow a dispatch, so the refresh token may be used.
 */
function isPreSend(error: unknown): boolean {
  return (
    error instanceof McpEgressError ||
    error instanceof McpNotSentError ||
    error instanceof InsecureTokenEndpointError
  );
}

function failure(error: unknown): GrantExchange<McpGrantSecret> {
  if (isPreSend(error)) return { outcome: 'not_sent' };

  if (error instanceof OAuthError && PERMANENT_CODES.has(String(error.code))) {
    return { outcome: 'permanent', reason: String(error.code) };
  }

  return { outcome: 'unknown' };
}

/** The recorded method, applied as it is: the token endpoint metadata is not read again. */
function recordedAuthentication(
  client: RevocationClient,
  basic: string | undefined,
) {
  return (headers: Headers, params: URLSearchParams) => {
    if (basic !== undefined) headers.set('authorization', `Basic ${basic}`);
    else params.set('client_id', client.clientId);

    if (
      client.tokenEndpointAuthMethod === 'client_secret_post' &&
      client.clientSecret !== undefined
    ) {
      params.set('client_secret', client.clientSecret);
    }
  };
}

const NEEDS_SECRET = new Set(['client_secret_basic', 'client_secret_post']);

type Authentication =
  | {
      readonly kind: 'ready';
      readonly apply: ReturnType<typeof recordedAuthentication>;
    }
  | { readonly kind: 'missing' | 'unencodable' };

/** How the recorded method applies, or why it cannot: nothing is sent in the second case. */
function authenticationFor(client: RevocationClient): Authentication {
  const needsSecret = NEEDS_SECRET.has(client.tokenEndpointAuthMethod);

  if (needsSecret && client.clientSecret === undefined) {
    return { kind: 'missing' };
  }

  if (client.tokenEndpointAuthMethod !== 'client_secret_basic') {
    return { kind: 'ready', apply: recordedAuthentication(client, undefined) };
  }

  try {
    return {
      kind: 'ready',
      apply: recordedAuthentication(
        client,
        btoa(`${client.clientId}:${client.clientSecret}`),
      ),
    };
  } catch {
    return { kind: 'unencodable' };
  }
}

type Prepared = {
  readonly send: McpFetchFunction;
  readonly authentication: Authentication;
};

/** Everything that can fail before a byte leaves: a failure here sends nothing. */
async function prepare(
  deps: McpGrantExchangeDeps,
  grant: McpGrantSecret,
): Promise<Prepared | undefined> {
  try {
    const client = await deps.client(grant);

    return {
      send: deps.fetch(grant),
      authentication: authenticationFor(client),
    };
  } catch {
    return undefined;
  }
}

/** The grant with the tokens of a refresh answer; the resource, issuer, client and endpoint stay. */
function replacement(
  deps: McpGrantExchangeDeps,
  grant: McpGrantSecret,
  tokens: OAuthTokens,
): GrantExchange<McpGrantSecret> {
  deps.protect(tokens.access_token);

  if (tokens.refresh_token !== undefined) deps.protect(tokens.refresh_token);

  return {
    outcome: 'refreshed',
    secret: {
      ...grant,
      accessToken: tokens.access_token,
      ...(tokens.refresh_token !== undefined && {
        refreshToken: tokens.refresh_token,
      }),
      tokenType: tokens.token_type,
      ...(tokens.scope !== undefined && { scope: tokens.scope }),
    },
    expiresAt:
      tokens.expires_in === undefined
        ? null
        : new Date(deps.now() + tokens.expires_in * 1000),
    accountLabel: null,
  };
}

async function requestRefresh(
  deps: McpGrantExchangeDeps,
  grant: McpGrantSecret,
  refreshToken: string,
  prepared: {
    send: McpFetchFunction;
    authenticate: ReturnType<typeof recordedAuthentication>;
  },
): Promise<GrantExchange<McpGrantSecret>> {
  try {
    const tokens = await refreshAuthorization(grant.issuer, {
      metadata: {
        issuer: grant.issuer,
        token_endpoint: grant.tokenEndpoint,
        authorization_endpoint: grant.tokenEndpoint,
        response_types_supported: ['code'],
      },
      clientInformation: { client_id: grant.clientId },
      refreshToken,
      resource: grant.resource,
      addClientAuthentication: prepared.authenticate,
      fetchFn: oauthFetchLike(prepared.send, 'refuse'),
    });

    return replacement(deps, grant, tokens);
  } catch (error) {
    return failure(error);
  }
}

/**
 * The MCP exchange of the grant refresher: one `refresh_token` request to the
 * recorded token endpoint, with the recorded resource, client id and method.
 * It runs no discovery and touches no registration, and no SDK message leaves
 * it: the outcome is one of the four the refresher knows.
 */
export function mcpGrantExchange(deps: McpGrantExchangeDeps) {
  return async (
    grant: McpGrantSecret,
  ): Promise<GrantExchange<McpGrantSecret>> => {
    if (grant.refreshToken === undefined) {
      return { outcome: 'permanent', reason: 'no_refresh_token' };
    }

    const prepared = await prepare(deps, grant);

    if (prepared === undefined) return { outcome: 'not_sent' };

    const { authentication } = prepared;

    if (authentication.kind !== 'ready') {
      return {
        outcome: 'permanent',
        reason:
          authentication.kind === 'missing'
            ? 'client_secret_missing'
            : 'client_secret_unencodable',
      };
    }

    return requestRefresh(deps, grant, grant.refreshToken, {
      send: prepared.send,
      authenticate: authentication.apply,
    });
  };
}
