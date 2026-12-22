import type { AuthorizationServerMetadata } from '@modelcontextprotocol/client';
import { z } from 'zod';

import type { CredentialKeyRing } from '../../credential-store/credential-keys';
import type { McpClientRegistrations } from '../../credential-store/mcp-client-registrations';
import type {
  BindingTarget,
  ClaimedOwnerLogin,
  OwnerLoginFinish,
  McpGrantSecret,
  OwnerMcpLogins,
} from '../../credential-store/mcp-grants';
import { pgErrorCode } from '../../db/pg-error';
import type { SteadConfig } from '../../instance-config/stead-config';
import type { McpPrivateHost } from '../../instance-config/stead-config';
import type { ResolveHost } from '../../web/egress';
import {
  createMcpFetch,
  type McpFetchDeps,
  type McpFetchFunction,
} from '../egress/mcp-fetch';
import { clientCredentialsOf } from '../oauth/client-credentials';
import type {
  McpClientIdentity,
  McpClientRegistry,
} from '../oauth/client-registry';
import type { CompletionValue } from '../oauth/completion-value';
import {
  definitionDigestMatches,
  keyedDefinitionDigest,
  type McpServerDefinitionFacts,
} from '../oauth/definition-digest';
import { discoverMcpOAuth, type McpDiscoveryResult } from '../oauth/discovery';
import {
  LOGIN_LIFETIME_MS,
  authorizeLogin,
  checkCallback,
  exchangeCode,
  loginFailure,
  offerFor,
} from '../oauth/installation-login';
import { McpOAuthError } from '../oauth/oauth-failure';
import { supersededBindings, workspaceEntryFacts } from './owner-binding';
import { registrableDomainWarning } from './registrable-domain';

/** The `state` of an owner login starts with `o.`: the callback page sends it to the API. */
const STATE_PREFIX = 'o.';

/** A Workspace entry with `oauth`, as the Machine resolved it, or a declaration of the owner. */
export type OwnerLoginEntry = {
  readonly url: string;
  readonly scope?: string;
};

/** What a Connect names, after the API took the Machine and the root from the Chat or the binding. */
export type OwnerConnectRequest = {
  readonly ownerUserId: string;
  readonly serverName: string;
  readonly entry: OwnerLoginEntry;
  /** The Machine and root of a Workspace entry; absent for a declaration of the owner. */
  readonly target?: BindingTarget;
  readonly chatId?: string;
};

/** What the owner sees beside the URL. The URL holds the `state`, so it goes only to this owner. */
export type OwnerConnectOffer = {
  /** Shown before the URL when the issuer has another registrable domain than the resource. */
  readonly warning?: string;
  readonly authorizationUrl: string;
  readonly serverName: string;
  readonly resourceOrigin: string;
  readonly issuerHost: string;
  readonly scope?: { readonly requested: string; readonly added: string };
};

export type OwnerLoginDeps = {
  readonly registry: Pick<
    McpClientRegistry,
    'resolveClient' | 'rejectExchange'
  >;
  readonly logins: Pick<
    OwnerMcpLogins,
    'challengeScope' | 'start' | 'claim' | 'discard' | 'finish'
  >;
  readonly registrations: Pick<McpClientRegistrations, 'find'>;
  readonly clients: SteadConfig['mcpOAuth']['clients'];
  readonly ring: CredentialKeyRing;
  /**
   * The admitted, redirect-free fetch of the owner requests of one server: no
   * exemption for the MCP server URL, the listed private hosts for the
   * authorization server (S13). The caller disposes of it.
   */
  readonly fetchFor: () => OwnerLoginFetch;
  /** Reads the Workspace entry of a login again, from its Machine and root. */
  readonly readEntry: (
    target: BindingTarget,
    serverName: string,
  ) => Promise<OwnerLoginEntry | undefined>;
  /** Reads the `oauth` declaration of this name again, on the owner's lane. */
  readonly readDeclared: (
    ownerUserId: string,
    serverName: string,
  ) => Promise<OwnerLoginEntry | undefined>;
  /** Sends the tokens of an exchange that lost its race for revocation, best effort. */
  readonly discardTokens: (grant: McpGrantSecret) => void;
  readonly protect: (value: string) => void;
  readonly now: () => number;
};

export type OwnerLoginResult = {
  readonly serverName: string;
  readonly chatId?: string;
};

/**
 * The fetches of the owner requests of a Workspace server, by purpose. A
 * request to the MCP server, its protected resource metadata included,
 * gets the fixed refusal set with no exemption, wherever a hint points it.
 * Only the authorization-server requests (its metadata, registration, token,
 * and revocation) may use a host that the operator listed in
 * `mcpOAuth.privateHosts` (S13). Both refuse redirects.
 */
export type OwnerLoginFetch = {
  readonly resource: McpFetchFunction;
  readonly authorization: McpFetchFunction;
  readonly dispose: () => void;
};

export function ownerLoginFetch(
  privateHosts: ReadonlyArray<McpPrivateHost>,
  resolve: ResolveHost,
  transport?: McpFetchDeps['fetch'],
): OwnerLoginFetch {
  const open = (hosts: ReadonlyArray<McpPrivateHost>) =>
    createMcpFetch({
      mode: { kind: 'oauth-request' },
      source: { kind: 'workspace' },
      privateHosts: hosts,
      resolve,
      fetch: transport,
    });

  const resource = open([]);
  const authorization = open(privateHosts);

  return {
    resource: resource.fetch,
    authorization: authorization.fetch,
    dispose: () => {
      resource.dispose();
      authorization.dispose();
    },
  };
}

const strings = z.array(z.string()).optional();

/** The fields of the stored metadata that the code exchange reads. */
const storedMetadataSchema = z.object({
  issuer: z.string(),
  authorization_endpoint: z.string(),
  token_endpoint: z.string(),
  response_types_supported: z.array(z.string()),
  registration_endpoint: z.string().optional(),
  revocation_endpoint: z.string().optional(),
  scopes_supported: strings,
  grant_types_supported: strings,
  token_endpoint_auth_methods_supported: strings,
  code_challenge_methods_supported: strings,
  authorization_response_iss_parameter_supported: z.boolean().optional(),
});

/** The metadata a login stored at its start, read back with the fields the exchange uses. */
function storedMetadata(value: unknown): AuthorizationServerMetadata {
  const parsed = storedMetadataSchema.safeParse(value);

  if (!parsed.success) throw new McpOAuthError('invalid_response');

  return parsed.data;
}

type Authorized = Awaited<ReturnType<typeof authorizeLogin>>;

/** Stores the login before its URL is shown (design D6). */
function recordLogin(
  deps: OwnerLoginDeps,
  request: OwnerConnectRequest,
  discovery: McpDiscoveryResult,
  authorized: Authorized,
): Promise<void> {
  const { client } = authorized;

  return deps.logins.start({
    ownerUserId: request.ownerUserId,
    state: authorized.state,
    serverName: request.serverName,
    resource: discovery.resource,
    issuer: discovery.issuer,
    issuerMetadata: discovery.metadata,
    client: {
      source: client.source,
      clientId: client.clientId,
      redirectUri: client.redirectUri,
      tokenEndpointAuthMethod: client.tokenEndpointAuthMethod,
      ...(client.registration !== undefined && {
        registration: client.registration,
      }),
    },
    codeVerifier: authorized.codeVerifier,
    digest: keyedDefinitionDigest(
      deps.ring,
      workspaceEntryFacts(request.serverName, request.entry),
    ),
    ...(request.target !== undefined && { target: request.target }),
    ...(request.chatId !== undefined && { chatId: request.chatId }),
    expiresAt: new Date(deps.now() + LOGIN_LIFETIME_MS),
  });
}

async function connect(
  deps: OwnerLoginDeps,
  request: OwnerConnectRequest,
  guarded: OwnerLoginFetch,
): Promise<OwnerConnectOffer> {
  const { ownerUserId, serverName, entry } = request;

  const discovery = await discoverMcpOAuth({
    serverUrl: entry.url,
    fetch: guarded.authorization,
    resourceFetch: guarded.resource,
  });

  const authorized = await authorizeLogin(
    {
      registry: deps.registry,
      fetch: guarded.authorization,
      protect: deps.protect,
      challengeScope: (key) => deps.logins.challengeScope(ownerUserId, key),
    },
    { url: entry.url, oauth: workspaceEntryFacts(serverName, entry).oauth },
    discovery,
    STATE_PREFIX,
  );

  deps.protect(authorized.authorizationUrl.href);
  await recordLogin(deps, request, discovery, authorized);

  return ownerOffer(serverName, discovery, authorized);
}

/** The Connect answer, with the warning first when the issuer is on another registrable domain. */
function ownerOffer(
  serverName: string,
  discovery: McpDiscoveryResult,
  authorized: Authorized,
): OwnerConnectOffer {
  const offer = offerFor(
    authorized.authorizationUrl,
    discovery,
    authorized.scope,
  );

  const warning = registrableDomainWarning(
    new URL(discovery.resource).hostname,
    offer.issuerHost,
  );

  return {
    ...(warning !== undefined && { warning }),
    authorizationUrl: offer.authorizationUrl,
    serverName,
    resourceOrigin: offer.resourceOrigin,
    issuerHost: offer.issuerHost,
    ...(offer.scope !== undefined && { scope: offer.scope }),
  };
}

/**
 * Starts an owner login: discovers the server outside any Run, picks the
 * client, stores the login row with the hash of its `state`, and only then
 * returns the authorization URL. The discovery changes no client set.
 */
export async function startOwnerLogin(
  deps: OwnerLoginDeps,
  request: OwnerConnectRequest,
): Promise<OwnerConnectOffer> {
  const guarded = deps.fetchFor();

  try {
    return await connect(deps, request, guarded);
  } catch (error) {
    throw loginFailure(error);
  } finally {
    guarded.dispose();
  }
}

/** The client of a claimed login, with the secret that its id has now. */
async function clientOf(
  deps: OwnerLoginDeps,
  login: ClaimedOwnerLogin,
): Promise<McpClientIdentity> {
  const method = login.client.tokenEndpointAuthMethod;

  if (
    method !== 'none' &&
    method !== 'client_secret_basic' &&
    method !== 'client_secret_post'
  ) {
    throw new McpOAuthError('invalid_response');
  }

  const credentials = await clientCredentialsOf(
    deps.registrations,
    deps.clients,
    { issuer: login.issuer, clientId: login.client.clientId },
    method,
  );

  return {
    source: login.client.source,
    clientId: login.client.clientId,
    ...(credentials.clientSecret !== undefined && {
      clientSecret: credentials.clientSecret,
    }),
    tokenEndpointAuthMethod: method,
    redirectUri: login.client.redirectUri,
    ...(login.client.registration !== undefined && {
      registration: login.client.registration,
    }),
  };
}

/** Every check before the code is sent anywhere: expiry, verifier, definition, callback. */
async function checkClaimed(
  deps: OwnerLoginDeps,
  ownerUserId: string,
  login: ClaimedOwnerLogin,
  completion: CompletionValue,
) {
  if (deps.now() > login.expiresAt.getTime()) {
    throw new McpOAuthError('login_expired');
  }

  if (login.codeVerifier === undefined) throw new McpOAuthError('key_missing');

  const entry =
    login.target === undefined
      ? await deps.readDeclared(ownerUserId, login.serverName)
      : await deps.readEntry(login.target, login.serverName);

  const facts =
    entry === undefined
      ? undefined
      : workspaceEntryFacts(login.serverName, entry);

  if (
    facts === undefined ||
    !definitionDigestMatches(deps.ring, facts, login.digest)
  ) {
    throw new McpOAuthError('server_changed');
  }

  const discovery: McpDiscoveryResult = {
    resource: login.resource,
    issuer: login.issuer,
    metadata: storedMetadata(login.issuerMetadata),
  };

  const client = await clientOf(deps, login);

  // Another process may complete the login, so it protects what it restores.
  deps.protect(login.codeVerifier);

  if (client.clientSecret !== undefined) deps.protect(client.clientSecret);

  checkCallback({ client, discovery }, completion);

  return { discovery, client, codeVerifier: login.codeVerifier, facts };
}

/** The binding a Workspace login writes, replacing the earlier ones of its entry. */
function bindingOf(
  ring: CredentialKeyRing,
  login: ClaimedOwnerLogin,
  facts: McpServerDefinitionFacts,
): OwnerLoginFinish['binding'] {
  if (login.target === undefined) return undefined;

  return {
    ...login.target,
    serverName: login.serverName,
    digest: login.digest,
    supersede: (rows) => supersededBindings(ring, facts, rows, login.digest),
  };
}

/** A five-character SQLSTATE: the server reported the error, so the transaction did not commit. */
const SQLSTATE = /^[0-9A-Z]{5}$/u;

/**
 * The final write. When the database reports an error, nothing was stored,
 * so the tokens are discarded before the error passes on. A lost connection
 * may have committed, so its tokens are kept rather than revoking a stored
 * grant.
 */
async function finishOrDiscard(
  deps: OwnerLoginDeps,
  ownerUserId: string,
  input: OwnerLoginFinish,
): ReturnType<OwnerLoginDeps['logins']['finish']> {
  try {
    return await deps.logins.finish(ownerUserId, input);
  } catch (error) {
    if (SQLSTATE.test(pgErrorCode(error) ?? '')) {
      deps.discardTokens(input.grant);
    }

    throw error;
  }
}

/** Exchanges the code and writes the grant and the binding, or revokes what it got. */
async function exchangeAndWrite(
  deps: OwnerLoginDeps,
  ownerUserId: string,
  login: ClaimedOwnerLogin,
  input: {
    readonly completion: CompletionValue;
    readonly fetch: McpFetchFunction;
  },
): Promise<OwnerLoginResult> {
  const held = await checkClaimed(deps, ownerUserId, login, input.completion);

  const { expiresIn, ...grant } = await exchangeCode(
    { registry: deps.registry, fetch: input.fetch, protect: deps.protect },
    held,
    input.completion,
  );

  const binding = bindingOf(deps.ring, login, held.facts);

  const written = await finishOrDiscard(deps, ownerUserId, {
    loginId: login.id,
    grant,
    expiresAt:
      expiresIn === undefined ? null : new Date(deps.now() + expiresIn * 1000),
    fence: login.fence,
    ...(binding === undefined
      ? { declaration: { name: login.serverName, url: held.facts.url } }
      : { binding }),
  });

  if (written === 'login_gone' || written === 'store_conflict') {
    deps.discardTokens(grant);

    throw new McpOAuthError('store_conflict');
  }

  return {
    serverName: login.serverName,
    ...(login.chatId !== undefined && { chatId: login.chatId }),
  };
}

/**
 * Completes an owner login under the identity of the session: it claims the
 * login of this owner and `state` in one statement, checks it, exchanges the
 * code outside any transaction, and writes the grant and the binding in one
 * transaction that also deletes the login row. Another owner's `state` finds
 * no login. A failure after the claim deletes the row.
 */
export async function completeOwnerLogin(
  deps: OwnerLoginDeps,
  ownerUserId: string,
  completion: CompletionValue,
): Promise<OwnerLoginResult> {
  const login = await deps.logins.claim(ownerUserId, completion.state);

  if (login === undefined) throw new McpOAuthError('login_not_found');

  // Only a claimed login makes these secrets: before the claim any signed-in
  // caller could add chosen text to the process-wide protected values.
  deps.protect(completion.code);
  deps.protect(completion.state);

  const guarded = deps.fetchFor();

  try {
    return await exchangeAndWrite(deps, ownerUserId, login, {
      completion,
      fetch: guarded.authorization,
    });
  } catch (error) {
    // Cleanup is best effort: the closed reason of the failure must survive it.
    await deps.logins.discard(ownerUserId, login.id).catch(() => undefined);

    throw loginFailure(error);
  } finally {
    guarded.dispose();
  }
}
