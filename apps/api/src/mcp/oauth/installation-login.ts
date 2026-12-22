import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

import {
  computeScopeUnion,
  exchangeAuthorization,
  startAuthorization,
} from '@modelcontextprotocol/client';
import { z } from 'zod';

import type { McpGrantSecret } from '../../credential-store/mcp-grants';
import type {
  McpGrantFence,
  McpGrants,
} from '../../credential-store/mcp-grants';
import type { McpFetchFunction } from '../egress/mcp-fetch';
import type { McpClientIdentity, McpClientRegistry } from './client-registry';
import { CALLBACK_PATH } from './client-document';
import {
  decodeCompletionValue,
  type CompletionValue,
} from './completion-value';
import { discoverMcpOAuth, type McpDiscoveryResult } from './discovery';
import { McpOAuthError, mapOAuthFailure } from './oauth-failure';
import { oauthFetchLike } from './oauth-http';

/** An installation login lives 10 minutes, as an owner login does. */
export const LOGIN_LIFETIME_MS = 10 * 60 * 1000;

/** The authorization URL limit of D6. */
const AUTHORIZATION_URL_LIMIT = 8192;

function hasControlCharacter(text: string): boolean {
  for (const character of text) {
    const code = character.codePointAt(0) ?? 0;

    if (code < 0x20 || code === 0x7f) return true;
  }

  return false;
}

/** The `state` of an installation login starts with `i.`: the callback page keeps it in the browser. */
const STATE_PREFIX = 'i.';

export type InstallationLoginServer = {
  readonly url: string;
  readonly oauth: Readonly<{ scope?: string; authorizationServer?: string }>;
};

export type InstallationLoginDeps = {
  readonly registry: Pick<
    McpClientRegistry,
    'resolveClient' | 'rejectExchange'
  >;
  readonly grants: Pick<McpGrants, 'save' | 'fence' | 'challengeScope'>;
  /** The admitted, redirect-free fetch of an `oauth-request`. */
  readonly fetch: McpFetchFunction;
  /** Adds a secret to the protected values before it is sent or stored. */
  readonly protect: (value: string) => void;
  readonly now: () => number;
};

/** What the operator sees beside the URL, so a differing host is noticed. */
export type InstallationLoginOffer = {
  readonly authorizationUrl: string;
  readonly resourceOrigin: string;
  readonly issuerHost: string;
  readonly hostsDiffer: boolean;
  /** The scope the URL requests, and which of its tokens only a server challenge added. */
  readonly scope?: { readonly requested: string; readonly added: string };
};

export type InstallationLogin = {
  readonly offer: InstallationLoginOffer;
  /**
   * Accepts exactly one completion value, whatever its outcome, then refuses
   * every later call. `currentDigest` reads the server definition again.
   */
  readonly complete: (
    value: string,
    currentDigest: () => string,
  ) => Promise<{ readonly resource: string; readonly issuer: string }>;
};

const tokenSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1).optional(),
  token_type: z.string().min(1),
  // Some servers answer `""` for no scope.
  scope: z
    .string()
    .transform((scope) => (scope === '' ? undefined : scope))
    .optional(),
  expires_in: z.number().positive().optional(),
});

const sha256 = (value: string) => createHash('sha256').update(value).digest();

/** Compares in constant time: both sides are hashed to one length first. */
function sameValue(left: string, right: string): boolean {
  return timingSafeEqual(sha256(left), sha256(right));
}

const isWithin = (host: string, parent: string) =>
  host === parent || host.endsWith(`.${parent}`);

/** Two hosts differ unless they are equal or one is a subdomain of the other. */
export function hostsDiffer(resourceHost: string, issuerHost: string): boolean {
  return (
    !isWithin(resourceHost, issuerHost) && !isWithin(issuerHost, resourceHost)
  );
}

function assertAuthorizationUrl(url: URL, scope: string | undefined): void {
  if (
    url.href.length > AUTHORIZATION_URL_LIMIT ||
    (scope !== undefined && hasControlCharacter(scope))
  ) {
    throw new McpOAuthError('authorization_url_invalid');
  }
}

type Held = {
  readonly state: string;
  readonly codeVerifier: string;
  readonly expiresAt: number;
  readonly digest: string;
  readonly discovery: McpDiscoveryResult;
  readonly client: McpClientIdentity;
  /** The grant of the key at the start: the completion writes only while it holds. */
  readonly fence: McpGrantFence;
};

/** What a code exchange needs of a login: the endpoints it consented to, its client, and its verifier. */
export type LoginExchangeInput = Pick<
  Held,
  'discovery' | 'client' | 'codeVerifier'
>;

/** What a code exchange needs: the client registry, the admitted fetch, and protection. */
export type LoginExchangeDeps = Pick<
  InstallationLoginDeps,
  'fetch' | 'protect'
> & { readonly registry: Pick<McpClientRegistry, 'rejectExchange'> };

function requestTokens(
  deps: LoginExchangeDeps,
  held: LoginExchangeInput,
  completion: CompletionValue,
) {
  const { discovery, client } = held;

  return exchangeAuthorization(discovery.issuer, {
    metadata: discovery.metadata,
    clientInformation: {
      client_id: client.clientId,
      ...(client.clientSecret !== undefined && {
        client_secret: client.clientSecret,
      }),
      token_endpoint_auth_method: client.tokenEndpointAuthMethod,
    },
    authorizationCode: completion.code,
    ...(completion.iss !== undefined && { iss: completion.iss }),
    codeVerifier: held.codeVerifier,
    redirectUri: client.redirectUri,
    resource: discovery.resource,
    fetchFn: oauthFetchLike(deps.fetch, 'refuse'),
  });
}

/** Exchanges the code; a failure that rejects the client deletes the registration it used. */
export async function exchangeCode(
  deps: LoginExchangeDeps,
  held: LoginExchangeInput,
  completion: CompletionValue,
): Promise<McpGrantSecret & { readonly expiresIn?: number }> {
  const { discovery, client } = held;

  try {
    const tokens = tokenSchema.parse(
      await requestTokens(deps, held, completion),
    );

    for (const secret of [tokens.access_token, tokens.refresh_token]) {
      if (secret !== undefined) deps.protect(secret);
    }

    return {
      accessToken: tokens.access_token,
      ...(tokens.refresh_token !== undefined && {
        refreshToken: tokens.refresh_token,
      }),
      tokenType: tokens.token_type,
      ...(tokens.scope !== undefined && { scope: tokens.scope }),
      resource: discovery.resource,
      issuer: discovery.issuer,
      tokenEndpoint: discovery.metadata.token_endpoint,
      clientId: client.clientId,
      tokenEndpointAuthMethod: client.tokenEndpointAuthMethod,
      ...(tokens.expires_in !== undefined && { expiresIn: tokens.expires_in }),
    };
  } catch (error) {
    throw new McpOAuthError(await deps.registry.rejectExchange(client, error));
  }
}

/**
 * The callback must arrive on the redirect URI of this login: a code on the
 * path of another issuer was sent there for another authorization server, so
 * it is never exchanged here.
 */
function assertCallbackPath(
  client: McpClientIdentity,
  completion: CompletionValue,
): void {
  const callbackPath =
    completion.segment === undefined
      ? CALLBACK_PATH
      : `${CALLBACK_PATH}/${completion.segment}`;

  if (new URL(client.redirectUri).pathname !== callbackPath) {
    throw new McpOAuthError('issuer_mismatch');
  }
}

/**
 * The checks before a code is sent anywhere: the callback arrived on the
 * redirect URI of this login, and a wrong or absent `iss` ends the login.
 */
export function checkCallback(
  held: Pick<Held, 'client' | 'discovery'>,
  completion: CompletionValue,
): void {
  assertCallbackPath(held.client, completion);

  const { metadata, issuer } = held.discovery;

  if (completion.iss !== undefined && completion.iss !== issuer) {
    throw new McpOAuthError('issuer_mismatch');
  }

  if (
    completion.iss === undefined &&
    metadata.authorization_response_iss_parameter_supported === true
  ) {
    throw new McpOAuthError('iss_required');
  }
}

async function finish(
  deps: InstallationLoginDeps,
  held: Held,
  value: string,
  currentDigest: () => string,
) {
  const completion = decodeCompletionValue(value);

  for (const secret of [completion.code, completion.state, value]) {
    deps.protect(secret);
  }

  if (deps.now() > held.expiresAt) throw new McpOAuthError('login_expired');

  if (!sameValue(completion.state, held.state)) {
    throw new McpOAuthError('state_mismatch');
  }

  if (currentDigest() !== held.digest)
    throw new McpOAuthError('server_changed');

  checkCallback(held, completion);

  const { expiresIn, ...grant } = await exchangeCode(deps, held, completion);

  const saved = await deps.grants.save(
    grant,
    expiresIn === undefined ? null : new Date(deps.now() + expiresIn * 1000),
    held.fence,
  );

  if (saved === undefined) throw new McpOAuthError('store_conflict');

  return { resource: grant.resource, issuer: grant.issuer };
}

/** What building an authorization URL needs. */
export type LoginAuthorizeDeps = Pick<
  InstallationLoginDeps,
  'fetch' | 'protect'
> & {
  readonly registry: Pick<McpClientRegistry, 'resolveClient'>;
  readonly challengeScope: (
    discovery: McpDiscoveryResult,
  ) => Promise<string | undefined>;
};

/**
 * Picks the client and builds the authorization URL with a fresh `state`
 * that starts with `statePrefix`, the PKCE verifier, the `resource`, and the
 * configured scope joined with the scope of the last challenge.
 */
export async function authorizeLogin(
  deps: LoginAuthorizeDeps,
  server: InstallationLoginServer,
  discovery: McpDiscoveryResult,
  statePrefix: string,
) {
  const client = await deps.registry.resolveClient({
    issuer: discovery.issuer,
    metadata: discovery.metadata,
    fetch: deps.fetch,
  });

  if (client.clientSecret !== undefined) deps.protect(client.clientSecret);

  const state = `${statePrefix}${randomBytes(32).toString('base64url')}`;
  deps.protect(state);

  // The scope that the last 403 challenge asked for joins the configured one.
  // The operator sees which tokens only the challenge added.
  const challenged = await deps.challengeScope(discovery);
  const scope = computeScopeUnion(server.oauth.scope, challenged);

  const { authorizationUrl, codeVerifier } = await startAuthorization(
    discovery.issuer,
    {
      metadata: discovery.metadata,
      clientInformation: { client_id: client.clientId },
      redirectUrl: client.redirectUri,
      ...(scope !== undefined && { scope }),
      state,
      resource: discovery.resource,
    },
  );

  assertAuthorizationUrl(authorizationUrl, scope);
  deps.protect(codeVerifier);

  return {
    client,
    state,
    authorizationUrl,
    codeVerifier,
    scope:
      scope === undefined ? undefined : scopeOffer(scope, server, challenged),
  };
}

function scopeOffer(
  requested: string,
  server: InstallationLoginServer,
  challenged: string | undefined,
): NonNullable<InstallationLoginOffer['scope']> {
  const configured = new Set(server.oauth.scope?.split(' '));

  const added = (challenged?.split(' ') ?? []).filter(
    (token) => !configured.has(token),
  );

  return { requested, added: added.join(' ') };
}

export function offerFor(
  authorizationUrl: URL,
  discovery: McpDiscoveryResult,
  scope: InstallationLoginOffer['scope'],
): InstallationLoginOffer {
  const resource = new URL(discovery.resource);
  const issuerHost = new URL(discovery.issuer).hostname;

  return {
    authorizationUrl: authorizationUrl.href,
    resourceOrigin: resource.origin,
    issuerHost,
    hostsDiffer: hostsDiffer(resource.hostname, issuerHost),
    ...(scope !== undefined && { scope }),
  };
}

/** An McpOAuthError keeps its guidance, such as the redirect URI to register. */
export function loginFailure(error: unknown): McpOAuthError {
  return error instanceof McpOAuthError
    ? error
    : new McpOAuthError(mapOAuthFailure(error));
}

function authorizeInstallation(
  deps: InstallationLoginDeps,
  server: InstallationLoginServer,
  discovery: McpDiscoveryResult,
) {
  const challengeScope = (key: McpDiscoveryResult) =>
    deps.grants.challengeScope(key);

  return authorizeLogin(
    { ...deps, challengeScope },
    server,
    discovery,
    STATE_PREFIX,
  );
}

/**
 * Starts an installation login: discovers the server, picks the client, and
 * builds the authorization URL. The `state`, the PKCE verifier, the digest and
 * the expiry stay in the returned closure and nowhere else, so only the
 * process that waits can complete it.
 */
export async function startInstallationLogin(
  deps: InstallationLoginDeps,
  server: InstallationLoginServer,
  digest: string,
): Promise<InstallationLogin> {
  try {
    const discovery = await discoverMcpOAuth({
      serverUrl: server.url,
      ...(server.oauth.authorizationServer !== undefined && {
        authorizationServer: server.oauth.authorizationServer,
      }),
      fetch: deps.fetch,
    });

    const { client, state, authorizationUrl, codeVerifier, scope } =
      await authorizeInstallation(deps, server, discovery);

    const held: Held = {
      fence: await deps.grants.fence(discovery),
      state,
      codeVerifier,
      expiresAt: deps.now() + LOGIN_LIFETIME_MS,
      digest,
      discovery,
      client,
    };

    let completed = false;

    return {
      offer: offerFor(authorizationUrl, discovery, scope),
      complete: async (value, currentDigest) => {
        if (completed) throw new McpOAuthError('login_completed');
        completed = true;

        return finish(deps, held, value, currentDigest);
      },
    };
  } catch (error) {
    throw loginFailure(error);
  }
}
