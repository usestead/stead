import { Logger } from '@nestjs/common';
import { isRecord, isString } from '@workspace/runtime-safety';
import {
  registerClient,
  type AuthorizationServerMetadata,
  type FetchLike,
  type OAuthClientMetadata,
} from '@modelcontextprotocol/client';

import type {
  McpClientRegistration,
  McpClientRegistrations,
  TokenEndpointAuthMethod,
} from '../../credential-store/mcp-client-registrations';
import type { SteadConfig } from '../../instance-config/stead-config';
import type { ResolveHost } from '../../web/egress';
import { admitMcpAddresses, type McpFetchFunction } from '../egress/mcp-fetch';
import { isMetadataHostName } from '../egress/address-judgment';
import { resolveRequestAddresses } from '../../web/egress';
import {
  clientDocumentUrl,
  isUsableRedirectOrigin,
  issuerRedirectUri,
  redirectUriFor,
} from './client-document';
import {
  McpOAuthError,
  mapOAuthFailure,
  type McpOAuthReason,
} from './oauth-failure';

/** A registration request is bounded to 15 s (`OAUTH_REQUEST_DEADLINE_MS`); waiters give up after 20 s. */
export const REGISTRATION_LOCK_TIMEOUT_MS = 20_000;

export type McpClientIdentity = {
  readonly source: 'configured' | 'document' | 'registered';
  readonly clientId: string;
  readonly clientSecret?: string;
  readonly tokenEndpointAuthMethod: TokenEndpointAuthMethod;
  readonly redirectUri: string;
  /** The stored row of a `registered` client, for a failed exchange to delete. */
  readonly registration?: { readonly id: string; readonly version: number };
};

export type McpClientRegistryDeps = {
  readonly store: Pick<McpClientRegistrations, 'find' | 'withLock' | 'delete'>;
  readonly settings: Pick<
    SteadConfig['mcpOAuth'],
    'clients' | 'clientMetadataDocument'
  >;
  /** The first `WEB_ORIGIN` entry. */
  readonly webOrigin: string;
  readonly resolve: ResolveHost;
  readonly lockTimeoutMs?: number;
};

export type McpClientRequest = {
  /** The exact issuer string of the metadata. */
  readonly issuer: string;
  readonly metadata: AuthorizationServerMetadata;
  /** The admitted, redirect-free fetch of an `oauth-request`. */
  readonly fetch: McpFetchFunction;
};

const PUBLIC_ADDRESS_SET = {
  source: { kind: 'workspace' },
  privateHosts: [],
} as const;

/**
 * An origin is public HTTPS when its scheme is https and every address the
 * host resolves to passes the fixed refusal set of admission. No operator
 * exemption applies: `mcpOAuth.privateHosts` never makes an origin public.
 */
export async function isPublicHttpsOrigin(
  origin: string,
  resolve: ResolveHost,
): Promise<boolean> {
  const url = URL.parse(origin);

  if (url === null || url.protocol !== 'https:') return false;

  if (isMetadataHostName(url.hostname)) return false;

  const resolution = await resolveRequestAddresses(
    url,
    AbortSignal.timeout(5000),
    new Map(),
    resolve,
  );

  if (resolution.kind !== 'addresses') return false;

  return (
    admitMcpAddresses(url, resolution.addresses, PUBLIC_ADDRESS_SET).length ===
    resolution.addresses.length
  );
}

const NULL_BODY_STATUSES = new Set([101, 204, 205, 304]);

/**
 * The SDK's `FetchLike` over the admitted fetch. The two packages declare
 * incompatible `RequestInit` and `Response` types for one runtime, so the
 * request is rebuilt from the four fields registration sends and the answer
 * is copied into a global `Response`. An answer that is a redirect fails: the
 * SDK would send the body again.
 */
export function refusingRedirects(send: McpFetchFunction): FetchLike {
  return async (url, init) => {
    const response = await send(url, {
      method: init?.method ?? 'POST',
      headers: Object.fromEntries(new Headers(init?.headers)),
      body: isString(init?.body) ? init.body : undefined,
      signal: init?.signal ?? undefined,
    });

    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel();

      throw new McpOAuthError('redirect_refused');
    }

    return new Response(
      NULL_BODY_STATUSES.has(response.status) ? null : await response.text(),
      {
        status: response.status,
        statusText: response.statusText,
        headers: Object.fromEntries(response.headers),
      },
    );
  };
}

/** An absent list means `client_secret_basic` (RFC 8414 section 2). */
function chooseAuthMethod(
  metadata: AuthorizationServerMetadata,
): TokenEndpointAuthMethod {
  const supported = metadata.token_endpoint_auth_methods_supported ?? [
    'client_secret_basic',
  ];

  if (supported.includes('none')) return 'none';

  return supported.includes('client_secret_basic')
    ? 'client_secret_basic'
    : 'client_secret_post';
}

function recordedAuthMethod(answered: string): TokenEndpointAuthMethod {
  if (
    answered === 'none' ||
    answered === 'client_secret_basic' ||
    answered === 'client_secret_post'
  ) {
    return answered;
  }

  throw new McpOAuthError('invalid_response');
}

function sameOrigin(left: string, right: string): boolean {
  const origin = URL.parse(left)?.origin;

  // An opaque origin serializes as "null" and matches nothing.
  return (
    origin !== undefined &&
    origin !== 'null' &&
    origin === URL.parse(right)?.origin
  );
}

/**
 * Hostile metadata can name a client that an attacker registered at another
 * server with this issuer's redirect URI. The code then reaches only the
 * token endpoint of the server that issued it when both endpoints share an
 * origin, or when the callback's `iss` must name this issuer.
 */
function issuerVerifiable(metadata: AuthorizationServerMetadata): boolean {
  return (
    metadata.authorization_response_iss_parameter_supported === true ||
    sameOrigin(metadata.authorization_endpoint, metadata.token_endpoint)
  );
}

function identityOf(registration: McpClientRegistration): McpClientIdentity {
  return {
    source: 'registered',
    clientId: registration.clientId,
    ...(registration.clientSecret !== undefined && {
      clientSecret: registration.clientSecret,
    }),
    tokenEndpointAuthMethod: registration.tokenEndpointAuthMethod,
    redirectUri: registration.redirectUri,
    registration: { id: registration.id, version: registration.version },
  };
}

/**
 * Presents one client for each installation and issuer: the configured
 * client, else the installation client metadata document, else a client the
 * installation registers once by dynamic client registration.
 */
export class McpClientRegistry {
  private readonly logger = new Logger(McpClientRegistry.name);

  constructor(private readonly deps: McpClientRegistryDeps) {}

  async resolveClient(request: McpClientRequest): Promise<McpClientIdentity> {
    if (!isUsableRedirectOrigin(this.deps.webOrigin)) {
      throw new McpOAuthError('redirect_uri_insecure');
    }

    // Only the document client uses the bare callback; every other client
    // uses the redirect URI of its issuer.
    const redirectUri = issuerRedirectUri(this.deps.webOrigin, request.issuer);
    const configured = this.configuredClient(request.issuer, redirectUri);

    if (configured !== undefined) return configured;

    if (await this.documentApplies(request.metadata)) {
      return {
        source: 'document',
        clientId: clientDocumentUrl(this.deps.webOrigin),
        tokenEndpointAuthMethod: 'none',
        redirectUri: redirectUriFor(this.deps.webOrigin),
      };
    }

    return this.registered(request, redirectUri);
  }

  /**
   * Maps a failed code exchange to its closed reason. `invalid_client` for a
   * stored registration deletes exactly that row; no other failure and no
   * refresh touches it.
   */
  async rejectExchange(
    client: McpClientIdentity,
    error: unknown,
  ): Promise<McpOAuthReason> {
    const reason = mapOAuthFailure(error);

    if (reason === 'invalid_client' && client.registration !== undefined) {
      await this.deps.store.delete(client.registration);
    }

    return reason;
  }

  private configuredClient(
    issuer: string,
    redirectUri: string,
  ): McpClientIdentity | undefined {
    const client = this.deps.settings.clients.find(
      (entry) => entry.issuer === issuer,
    );

    if (client === undefined) return undefined;

    if (
      client.redirectUri !== undefined &&
      client.redirectUri !== redirectUri
    ) {
      throw new McpOAuthError(
        'configured_redirect_mismatch',
        `Register ${redirectUri} for this client at the authorization server, and set redirectUri to it or leave it out.`,
      );
    }

    return {
      source: 'configured',
      clientId: client.clientId,
      ...(client.clientSecret !== undefined && {
        clientSecret: client.clientSecret,
      }),
      tokenEndpointAuthMethod: client.tokenEndpointAuthMethod,
      redirectUri,
    };
  }

  /**
   * The document client is the same for every issuer, so only the `iss`
   * check tells two issuers apart for it: it is used only when the metadata
   * also advertises `iss` support (OQ13).
   */
  private async documentApplies(
    metadata: AuthorizationServerMetadata,
  ): Promise<boolean> {
    return (
      this.deps.settings.clientMetadataDocument &&
      metadata.client_id_metadata_document_supported === true &&
      metadata.authorization_response_iss_parameter_supported === true &&
      (await isPublicHttpsOrigin(this.deps.webOrigin, this.deps.resolve))
    );
  }

  private async registered(
    request: McpClientRequest,
    redirectUri: string,
  ): Promise<McpClientIdentity> {
    if (request.metadata.registration_endpoint === undefined) {
      throw new McpOAuthError('no_client');
    }

    if (!issuerVerifiable(request.metadata)) {
      throw new McpOAuthError('issuer_unverifiable');
    }

    try {
      return await this.deps.store.withLock(
        {
          issuer: request.issuer,
          lockTimeoutMs:
            this.deps.lockTimeoutMs ?? REGISTRATION_LOCK_TIMEOUT_MS,
        },
        async (locked) => {
          if (locked.current?.redirectUri === redirectUri) {
            return identityOf(locked.current);
          }

          return identityOf(
            await locked.replace(await this.register(request, redirectUri)),
          );
        },
      );
    } catch (error) {
      return this.afterFailedRegistration(request, redirectUri, error);
    }
  }

  /** A waiter whose lock wait ended reads the row the first caller wrote, or fails with a retry message. */
  private async afterFailedRegistration(
    request: McpClientRequest,
    redirectUri: string,
    error: unknown,
  ): Promise<McpClientIdentity> {
    const reason = mapOAuthFailure(error);

    if (reason === 'registration_busy') {
      const current = await this.deps.store.find(request.issuer);

      if (current?.redirectUri === redirectUri) return identityOf(current);
    }

    if (reason === 'request_failed') this.logUnexpected(error);

    throw new McpOAuthError(reason);
  }

  /** Logs the class and code of a fault that is not an OAuth failure, never its message. */
  private logUnexpected(error: unknown): void {
    const name = error instanceof Error ? error.name : 'non-Error';

    const code =
      isRecord(error) && isString(error.code) ? ` (code ${error.code})` : '';

    this.logger.error(`Client registration failed: ${name}${code}`);
  }

  private async register(request: McpClientRequest, redirectUri: string) {
    const method = chooseAuthMethod(request.metadata);

    const clientMetadata: OAuthClientMetadata = {
      redirect_uris: [redirectUri],
      token_endpoint_auth_method: method,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      client_name: 'Stead',
      application_type: 'web',
    };

    const registered = await registerClient(request.issuer, {
      metadata: request.metadata,
      clientMetadata,
      fetchFn: refusingRedirects(request.fetch),
    });

    // An answer that names no method and holds no secret is a public client:
    // a secret method without a secret cannot work. An answer that names a
    // secret method must hold the secret.
    const recorded =
      registered.token_endpoint_auth_method === undefined &&
      registered.client_secret === undefined
        ? 'none'
        : recordedAuthMethod(registered.token_endpoint_auth_method ?? method);

    // The method none wins over a secret the server returned with it.
    const clientSecret =
      recorded === 'none' ? undefined : registered.client_secret;

    if (recorded !== 'none' && clientSecret === undefined) {
      throw new McpOAuthError('invalid_response');
    }

    return {
      clientId: registered.client_id,
      ...(clientSecret !== undefined && { clientSecret }),
      redirectUri,
      tokenEndpointAuthMethod: recorded,
    };
  }
}
