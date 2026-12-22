import {
  InsecureTokenEndpointError,
  OAuthError,
  refreshAuthorization,
  type OAuthTokens,
} from '@modelcontextprotocol/client';
import { z } from 'zod';

import {
  isStorableMcpGrant,
  type GrantExchange,
  type McpGrantSecret,
} from '../../credential-store/mcp-grants';
import {
  McpEgressError,
  McpNotSentError,
  type McpFetchFunction,
} from '../egress/mcp-fetch';
import { oauthFetchLike } from './oauth-http';
import { basicAuthorization, type RevocationClient } from './revocation';

export type McpGrantExchangeDeps = {
  /** The admitted, redirect-free fetch of an `oauth-request`. A throw sends nothing. */
  readonly fetch: () => McpFetchFunction;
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
 * undici's `fetch failed` over a refused TCP connection. A refusal answers the
 * connect, so no byte of the request left. With several addresses the cause is
 * an `AggregateError` of connect attempts that carries the first one's code.
 * A reset, a timeout or an abort may follow a dispatch and does not match.
 */
const refusedConnectionSchema = z.object({
  cause: z.object({ code: z.literal('ECONNREFUSED') }),
});

/**
 * Whether a failure happened before any byte of the request left. Only these
 * are safe to try again: a redirect answer, a timeout, a 5xx and an
 * unreadable answer all follow a dispatch, so the refresh token may be used.
 */
function isPreSend(error: unknown): boolean {
  return (
    error instanceof McpEgressError ||
    error instanceof McpNotSentError ||
    error instanceof InsecureTokenEndpointError ||
    refusedConnectionSchema.safeParse(error).success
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
  authorization: string | undefined,
) {
  return (headers: Headers, params: URLSearchParams) => {
    if (authorization !== undefined)
      headers.set('authorization', authorization);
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

/** How the recorded method applies, or `undefined` when a secret is missing: nothing is sent then. */
function authenticationFor(
  client: RevocationClient,
): ReturnType<typeof recordedAuthentication> | undefined {
  const { clientSecret } = client;

  if (
    NEEDS_SECRET.has(client.tokenEndpointAuthMethod) &&
    clientSecret === undefined
  ) {
    return undefined;
  }

  return recordedAuthentication(
    client,
    client.tokenEndpointAuthMethod === 'client_secret_basic' &&
      clientSecret !== undefined
      ? basicAuthorization(client.clientId, clientSecret)
      : undefined,
  );
}

type Prepared = {
  readonly send: McpFetchFunction;
  readonly authentication: ReturnType<typeof authenticationFor>;
};

/** Everything that can fail before a byte leaves: a failure here sends nothing. */
async function prepare(
  deps: McpGrantExchangeDeps,
  grant: McpGrantSecret,
): Promise<Prepared | undefined> {
  try {
    const client = await deps.client(grant);

    return {
      send: deps.fetch(),
      authentication: authenticationFor(client),
    };
  } catch {
    return undefined;
  }
}

/**
 * The grant with the tokens of a refresh answer; the resource, issuer, client
 * and endpoint stay. An answer that no stored grant could hold is `unknown`:
 * the issuer may already have used the refresh token.
 */
function replacement(
  deps: McpGrantExchangeDeps,
  grant: McpGrantSecret,
  tokens: OAuthTokens,
): GrantExchange<McpGrantSecret> {
  const secret: McpGrantSecret = {
    ...grant,
    accessToken: tokens.access_token,
    ...(tokens.refresh_token !== undefined && {
      refreshToken: tokens.refresh_token,
    }),
    tokenType: tokens.token_type,
    // An empty scope names none, as an absent one, so the recorded scope stays.
    ...(tokens.scope !== undefined &&
      tokens.scope !== '' && { scope: tokens.scope }),
  };

  const expiresAt =
    tokens.expires_in === undefined
      ? null
      : new Date(deps.now() + tokens.expires_in * 1000);

  if (!isStorableMcpGrant(secret) || Number.isNaN(expiresAt?.getTime())) {
    return { outcome: 'unknown' };
  }

  deps.protect(secret.accessToken);

  if (secret.refreshToken !== undefined) deps.protect(secret.refreshToken);

  return { outcome: 'refreshed', secret, expiresAt, accountLabel: null };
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
  let status = 0;

  const send: McpFetchFunction = async (input, init) => {
    const response = await prepared.send(input, init);
    status = response.status;

    return response;
  };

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
      fetchFn: oauthFetchLike(send, 'refuse'),
    });

    return replacement(deps, grant, tokens);
  } catch (error) {
    // A 5xx answer is ambiguous, whatever error code its body names.
    return status >= 500 ? { outcome: 'unknown' } : failure(error);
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

    if (authentication === undefined) {
      return { outcome: 'permanent', reason: 'client_secret_missing' };
    }

    return requestRefresh(deps, grant, grant.refreshToken, {
      send: prepared.send,
      authenticate: authentication,
    });
  };
}
