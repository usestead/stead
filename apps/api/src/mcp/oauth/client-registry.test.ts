import {
  OAuthError,
  type AuthorizationServerMetadata,
} from '@modelcontextprotocol/client';
import { Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';

import { Response } from 'undici';
import { describe, expect, it, vi, type Mock } from 'vitest';
import { isString } from '@workspace/runtime-safety';
import { z } from 'zod';

import type {
  McpClientRegistration,
  McpClientRegistrations,
} from '../../credential-store/mcp-client-registrations';
import type { McpOAuthClient } from '../../instance-config/stead-config';
import type { McpFetchFunction } from '../egress/mcp-fetch';
import { McpRegistrationBusyError } from '../../credential-store/storage/mcp-client-registrations';
import {
  McpClientRegistry,
  isPublicHttpsOrigin,
  refusingRedirects,
  type McpClientRegistryDeps,
} from './client-registry';
import { McpOAuthError } from './oauth-failure';

const ISSUER = 'https://auth.example';
const ORIGIN = 'https://stead.example';

const segmentOf = (issuer: string) =>
  createHash('sha256').update(issuer).digest('base64url');

/** The bare callback: the document client's only redirect URI. */
const BARE_REDIRECT = `${ORIGIN}/oauth/mcp/callback`;
const REDIRECT = `${BARE_REDIRECT}/${segmentOf(ISSUER)}`;
const PUBLIC_ADDRESS = '93.184.216.34';
const RAW_BODY_MARKER = 'RAW-BODY-MARKER-7c1f';

function metadata(
  overrides: Partial<AuthorizationServerMetadata> = {},
): AuthorizationServerMetadata {
  return {
    issuer: ISSUER,
    authorization_endpoint: `${ISSUER}/authorize`,
    token_endpoint: `${ISSUER}/token`,
    registration_endpoint: `${ISSUER}/register`,
    response_types_supported: ['code'],
    token_endpoint_auth_methods_supported: ['none'],
    ...overrides,
  };
}

const resolveTo = (address: string) => () =>
  Promise.resolve([
    { address, family: address.includes(':') ? (6 as const) : (4 as const) },
  ]);

/** An in-memory store with the lock semantics the registry relies on. */
function memoryStore(initial?: McpClientRegistration) {
  let row = initial;
  const deleted: Array<{ id: string; version: number }> = [];
  let tail: Promise<unknown> = Promise.resolve();

  const store: Pick<McpClientRegistrations, 'find' | 'withLock' | 'delete'> = {
    find: () => Promise.resolve(row),
    withLock: (_input, work) => {
      const run = tail.then(() =>
        work({
          current: row,
          replace: (client) => {
            row = { ...client, id: `row-${client.clientId}`, version: 1 };

            return Promise.resolve(row);
          },
        }),
      );

      tail = run.catch(() => undefined);

      return run;
    },
    delete: (registration) => {
      deleted.push(registration);

      return Promise.resolve(true);
    },
  };

  return { store, deleted, current: () => row };
}

type RegistrationBody = {
  client_id?: string;
  client_secret?: string;
  token_endpoint_auth_method?: string;
  redirect_uris?: Array<string>;
};

const submittedSchema = z.object({
  application_type: z.string(),
  redirect_uris: z.array(z.string()),
  token_endpoint_auth_method: z.string(),
});

function registrationResponse(body: RegistrationBody, status = 201) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function setup(
  options: {
    settings?: Partial<McpClientRegistryDeps['settings']>;
    webOrigin?: string;
    address?: string;
    initial?: McpClientRegistration;
    answer?: () => Response;
  } = {},
) {
  const memory = memoryStore(options.initial);

  const send = vi.fn<McpFetchFunction>(() =>
    Promise.resolve(
      options.answer?.() ??
        registrationResponse({
          client_id: 'registered-1',
          redirect_uris: [REDIRECT],
        }),
    ),
  );

  const registry = new McpClientRegistry({
    store: memory.store,
    settings: {
      clients: [],
      clientMetadataDocument: true,
      ...options.settings,
    },
    webOrigin: options.webOrigin ?? ORIGIN,
    resolve: resolveTo(options.address ?? PUBLIC_ADDRESS),
  });

  const resolveClient = (meta = metadata()) =>
    registry.resolveClient({ issuer: ISSUER, metadata: meta, fetch: send });

  return { ...memory, registry, send, resolveClient };
}

const configured: McpOAuthClient = {
  issuer: ISSUER,
  clientId: 'configured-1',
  clientSecret: 'configured-secret-value-0123456789',
  tokenEndpointAuthMethod: 'client_secret_basic',
};

async function failureOf(promise: Promise<unknown>): Promise<Error> {
  return promise.then(
    () => new Error('expected a failure'),
    (error: unknown) =>
      error instanceof Error ? error : new Error('a non-error was thrown'),
  );
}

describe('the client order', () => {
  it('A configured client wins', async () => {
    const { resolveClient, send } = setup({
      settings: { clients: [configured] },
    });

    const client = await resolveClient(
      metadata({ client_id_metadata_document_supported: true }),
    );

    expect(client).toMatchObject({
      source: 'configured',
      clientId: 'configured-1',
      clientSecret: configured.clientSecret,
      tokenEndpointAuthMethod: 'client_secret_basic',
      redirectUri: REDIRECT,
    });
    expect(send).not.toHaveBeenCalled();
  });

  it('CIMD is used when advertised', async () => {
    const { resolveClient, send, current } = setup();

    const client = await resolveClient(
      metadata({
        client_id_metadata_document_supported: true,
        authorization_response_iss_parameter_supported: true,
      }),
    );

    expect(client).toStrictEqual({
      source: 'document',
      clientId: `${ORIGIN}/oauth/mcp/client.json`,
      tokenEndpointAuthMethod: 'none',
      redirectUri: BARE_REDIRECT,
    });
    expect(send).not.toHaveBeenCalled();
    expect(current()).toBeUndefined();
  });

  it.each([undefined, false])(
    'CIMD without iss support uses DCR (iss support %s)',
    async (issSupported) => {
      // The endpoints share an origin, so the origin rule allows DCR.
      const { resolveClient, send } = setup();

      const client = await resolveClient(
        metadata({
          client_id_metadata_document_supported: true,
          authorization_response_iss_parameter_supported: issSupported,
        }),
      );

      expect(client).toMatchObject({
        source: 'registered',
        redirectUri: REDIRECT,
      });
      expect(send).toHaveBeenCalledTimes(1);
    },
  );

  it('Hostile metadata reuses the client of an honest server: the redirect URI names its own issuer', async () => {
    const { registry, send } = setup();
    const hostile = 'https://hostile.example';

    const client = await registry.resolveClient({
      issuer: hostile,
      // The authorization endpoint stays at the honest server; with iss
      // support the origin rule lets the login reach the redirect URI.
      metadata: metadata({
        issuer: hostile,
        token_endpoint: `${hostile}/token`,
        authorization_response_iss_parameter_supported: true,
      }),
      fetch: send,
    });

    expect(client.redirectUri).toBe(`${BARE_REDIRECT}/${segmentOf(hostile)}`);
    expect(client.redirectUri).not.toBe(REDIRECT);
  });

  it('A hostile registration returns the document URL: it keeps the segment of its issuer', async () => {
    const { resolveClient } = setup({
      answer: () =>
        registrationResponse({
          client_id: `${ORIGIN}/oauth/mcp/client.json`,
          redirect_uris: [REDIRECT],
        }),
    });

    const client = await resolveClient(
      metadata({
        authorization_endpoint: 'https://honest.example/authorize',
        authorization_response_iss_parameter_supported: true,
      }),
    );

    expect(client).toMatchObject({
      source: 'registered',
      clientId: `${ORIGIN}/oauth/mcp/client.json`,
      redirectUri: REDIRECT,
    });
  });

  it('A private origin falls back to DCR', async () => {
    const { resolveClient, send } = setup({ address: '10.0.0.5' });

    const client = await resolveClient(
      metadata({ client_id_metadata_document_supported: true }),
    );

    expect(client.source).toBe('registered');
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('A mixed public and private answer is not public', async () => {
    expect(
      await isPublicHttpsOrigin(ORIGIN, () =>
        Promise.resolve([
          { address: PUBLIC_ADDRESS, family: 4 as const },
          { address: '10.0.0.5', family: 4 as const },
        ]),
      ),
    ).toBe(false);
  });

  it('A listed host does not make an origin public', async () => {
    // The check takes no list: a private address stays private for any origin.
    expect(
      await isPublicHttpsOrigin('https://stead.lan', resolveTo('10.0.0.5')),
    ).toBe(false);
  });

  it('An http origin is not public', async () => {
    const { resolveClient, send } = setup({
      webOrigin: 'http://localhost:3000',
    });

    const client = await resolveClient(
      metadata({ client_id_metadata_document_supported: true }),
    );

    expect(client.source).toBe('registered');
    expect(client.redirectUri).toBe(
      `http://localhost:3000/oauth/mcp/callback/${segmentOf(ISSUER)}`,
    );
    expect(send).toHaveBeenCalledTimes(1);
  });

  it.each([undefined, false])(
    'The server does not advertise CIMD (%s)',
    async (supported) => {
      const { resolveClient, send } = setup();

      const client = await resolveClient(
        metadata({ client_id_metadata_document_supported: supported }),
      );

      expect(client.source).toBe('registered');
      expect(send).toHaveBeenCalledTimes(1);
    },
  );

  it('The switch is off', async () => {
    const { resolveClient } = setup({
      settings: { clientMetadataDocument: false },
    });

    const client = await resolveClient(
      metadata({ client_id_metadata_document_supported: true }),
    );

    expect(client.source).toBe('registered');
  });

  it('No client is possible', async () => {
    const { resolveClient, send } = setup();

    const error = await failureOf(
      resolveClient(metadata({ registration_endpoint: undefined })),
    );

    expect(error).toBeInstanceOf(McpOAuthError);
    expect(error).toMatchObject({ reason: 'no_client' });
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    ['A configured client with the bare callback', BARE_REDIRECT],
    ['A configured client with another redirect URI', 'https://old.example/cb'],
  ])(
    '%s cannot log in: the guidance shows its redirect URI',
    async (_name, redirectUri) => {
      const { resolveClient, send } = setup({
        settings: { clients: [{ ...configured, redirectUri }] },
      });

      const error = await failureOf(resolveClient());

      expect(error).toMatchObject({ reason: 'configured_redirect_mismatch' });
      expect(error.message).toContain(`Register ${REDIRECT} for this client`);
      expect(send).not.toHaveBeenCalled();
    },
  );

  it('A non-loopback http origin cannot log in', async () => {
    const { resolveClient, send } = setup({ webOrigin: 'http://stead.lan' });

    expect(await failureOf(resolveClient())).toMatchObject({
      reason: 'redirect_uri_insecure',
    });
    expect(send).not.toHaveBeenCalled();
  });
});

describe('dynamic client registration', () => {
  it('sends web application metadata and records a public method', async () => {
    const { resolveClient, send, current } = setup();

    const client = await resolveClient();
    const [url, init] = send.mock.calls[0] ?? [];

    const body = submittedSchema.parse(
      JSON.parse(isString(init?.body) ? init.body : ''),
    );

    expect(String(url)).toBe(`${ISSUER}/register`);
    expect(body).toMatchObject({
      application_type: 'web',
      redirect_uris: [REDIRECT],
      token_endpoint_auth_method: 'none',
    });
    expect(client).toMatchObject({
      source: 'registered',
      clientId: 'registered-1',
      tokenEndpointAuthMethod: 'none',
    });
    expect(current()).toMatchObject({ redirectUri: REDIRECT });
  });

  it('records the secret and the method of a confidential client', async () => {
    const { resolveClient } = setup({
      answer: () =>
        registrationResponse({
          client_id: 'c2',
          redirect_uris: [REDIRECT],
          client_secret: 'registered-secret-0123456789',
          token_endpoint_auth_method: 'client_secret_post',
        }),
    });

    expect(
      await resolveClient(
        metadata({
          token_endpoint_auth_methods_supported: ['client_secret_post'],
        }),
      ),
    ).toMatchObject({
      clientSecret: 'registered-secret-0123456789',
      tokenEndpointAuthMethod: 'client_secret_post',
    });
  });

  it('reuses a stored registration for the same redirect URI', async () => {
    const { resolveClient, send } = setup({
      initial: {
        id: 'row-1',
        version: 3,
        clientId: 'stored-1',
        redirectUri: REDIRECT,
        tokenEndpointAuthMethod: 'none',
      },
    });

    expect(await resolveClient()).toMatchObject({
      clientId: 'stored-1',
      registration: { id: 'row-1', version: 3 },
    });
    expect(send).not.toHaveBeenCalled();
  });

  it('The web origin changes: the next login registers a new client', async () => {
    const { resolveClient, send, current } = setup({
      initial: {
        id: 'row-1',
        version: 1,
        clientId: 'stored-1',
        redirectUri: 'https://old.example/oauth/mcp/callback',
        tokenEndpointAuthMethod: 'none',
      },
    });

    const client = await resolveClient();

    expect(client.clientId).toBe('registered-1');
    expect(send).toHaveBeenCalledTimes(1);
    expect(current()?.redirectUri).toBe(REDIRECT);
  });

  it('A raw body is not passed on', async () => {
    const { resolveClient } = setup({
      answer: () =>
        new Response(
          JSON.stringify({
            error: 'invalid_redirect_uri',
            note: RAW_BODY_MARKER,
          }),
          { status: 400 },
        ),
    });

    const error = await failureOf(resolveClient());

    expect(error).toMatchObject({ reason: 'registration_rejected' });
    expect(JSON.stringify(error)).not.toContain(RAW_BODY_MARKER);
    expect(error.message).not.toContain(RAW_BODY_MARKER);
    expect(String(error.stack)).not.toContain(RAW_BODY_MARKER);
  });

  it('A malformed answer maps to a closed reason with no detail', async () => {
    const { resolveClient } = setup({
      answer: () => registrationResponse({ client_secret: RAW_BODY_MARKER }),
    });

    const error = await failureOf(resolveClient());

    expect(error).toMatchObject({ reason: 'invalid_response' });
    expect(error.message).not.toContain(RAW_BODY_MARKER);
  });

  it('A registration redirect is refused and the body is not sent again', async () => {
    const { resolveClient, send } = setup({
      answer: () =>
        new Response(null, {
          status: 307,
          headers: { location: `${ISSUER}/elsewhere` },
        }),
    });

    expect(await failureOf(resolveClient())).toMatchObject({
      reason: 'redirect_refused',
    });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('honours the method none and drops a secret the server returned with it', async () => {
    const { resolveClient, current } = setup({
      answer: () =>
        registrationResponse({
          client_id: 'c3',
          redirect_uris: [REDIRECT],
          client_secret: 'registered-secret-0123456789',
          token_endpoint_auth_method: 'none',
        }),
    });

    expect(await resolveClient()).toStrictEqual({
      source: 'registered',
      clientId: 'c3',
      tokenEndpointAuthMethod: 'none',
      redirectUri: REDIRECT,
      registration: { id: 'row-c3', version: 1 },
    });
    expect(current()).toStrictEqual({
      id: 'row-c3',
      version: 1,
      clientId: 'c3',
      redirectUri: REDIRECT,
      tokenEndpointAuthMethod: 'none',
    });
  });
});

describe('a registered client and split endpoints (mix-up)', () => {
  const MESSAGE =
    'The authorization server sends authorization and token requests to different origins and does not advertise iss, so a registered client could be used against another server; configure a client for this issuer in mcpOAuth.clients.';

  const split = (overrides: Partial<AuthorizationServerMetadata> = {}) =>
    metadata({
      authorization_endpoint: 'https://login.example/authorize',
      ...overrides,
    });

  it('registers when both endpoints share an origin', async () => {
    const { resolveClient, send } = setup();

    const client = await resolveClient(
      metadata({
        authorization_endpoint: `${ISSUER}/oauth/authorize`,
        token_endpoint: `${ISSUER}/v2/token`,
      }),
    );

    expect(client.source).toBe('registered');
    expect(send).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['another host', 'https://login.example/authorize'],
    ['another port', 'https://auth.example:8443/authorize'],
    ['another scheme', 'http://auth.example/authorize'],
  ])(
    'refuses %s without iss support and sends no registration',
    async (_name, authorizationEndpoint) => {
      const { resolveClient, send, current } = setup();

      const error = await failureOf(
        resolveClient(
          metadata({ authorization_endpoint: authorizationEndpoint }),
        ),
      );

      expect(error).toBeInstanceOf(McpOAuthError);
      expect(error).toMatchObject({ reason: 'issuer_unverifiable' });
      expect(error.message).toBe(MESSAGE);
      expect(send).not.toHaveBeenCalled();
      expect(current()).toBeUndefined();
    },
  );

  it('refuses an iss flag that is false', async () => {
    const { resolveClient, send } = setup();

    expect(
      await failureOf(
        resolveClient(
          split({ authorization_response_iss_parameter_supported: false }),
        ),
      ),
    ).toMatchObject({ reason: 'issuer_unverifiable' });
    expect(send).not.toHaveBeenCalled();
  });

  it('refuses a stored registration: the metadata is judged at every login', async () => {
    const { resolveClient, send } = setup({
      initial: {
        id: 'row-1',
        version: 3,
        clientId: 'stored-1',
        redirectUri: REDIRECT,
        tokenEndpointAuthMethod: 'none',
      },
    });

    expect(await failureOf(resolveClient(split()))).toMatchObject({
      reason: 'issuer_unverifiable',
    });
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    ['unparsable endpoints', 'not a url', 'also not a url'],
    ['an unparsable token endpoint', `${ISSUER}/authorize`, 'not a url'],
    ['opaque origins', 'custom:authorize', 'custom:token'],
  ])('treats %s as split', async (_name, authorization, token) => {
    const { resolveClient } = setup();

    expect(
      await failureOf(
        resolveClient(
          metadata({
            authorization_endpoint: authorization,
            token_endpoint: token,
          }),
        ),
      ),
    ).toMatchObject({ reason: 'issuer_unverifiable' });
  });

  it('registers when the server advertises iss support', async () => {
    const { resolveClient, send } = setup();

    const client = await resolveClient(
      split({ authorization_response_iss_parameter_supported: true }),
    );

    expect(client).toMatchObject({
      source: 'registered',
      clientId: 'registered-1',
    });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('A configured client is exempt', async () => {
    const { resolveClient, send } = setup({
      settings: { clients: [configured] },
    });

    expect(await resolveClient(split())).toMatchObject({
      source: 'configured',
      clientId: 'configured-1',
    });
    expect(send).not.toHaveBeenCalled();
  });

  it('A server with no registration endpoint still says no_client', async () => {
    const { resolveClient } = setup();

    expect(
      await failureOf(
        resolveClient(split({ registration_endpoint: undefined })),
      ),
    ).toMatchObject({ reason: 'no_client' });
  });
});

describe('a failed exchange', () => {
  const registered = {
    source: 'registered',
    clientId: 'c',
    tokenEndpointAuthMethod: 'none',
    redirectUri: REDIRECT,
    registration: { id: 'row-1', version: 4 },
  } as const;

  it('deletes exactly the stored registration on invalid_client', async () => {
    const { registry, deleted } = setup();

    const reason = await registry.rejectExchange(
      registered,
      new OAuthError('invalid_client', `description ${RAW_BODY_MARKER}`),
    );

    expect(reason).toBe('invalid_client');
    expect(deleted).toStrictEqual([{ id: 'row-1', version: 4 }]);
  });

  it.each([
    ['invalid_grant', 'invalid_grant'],
    ['server_error', 'server_error'],
    ['access_denied', 'request_rejected'],
  ])('keeps the registration on %s', async (code, expected) => {
    const { registry, deleted } = setup();

    expect(
      await registry.rejectExchange(registered, new OAuthError(code, 'x')),
    ).toBe(expected);
    expect(deleted).toStrictEqual([]);
  });

  it('deletes nothing for a client that is not stored', async () => {
    const { registry, deleted } = setup();

    await registry.rejectExchange(
      { ...registered, source: 'configured', registration: undefined },
      new OAuthError('invalid_client', 'x'),
    );

    expect(deleted).toStrictEqual([]);
  });

  it('maps a timeout and an unknown failure to closed reasons', async () => {
    const { registry } = setup();

    expect(
      await registry.rejectExchange(
        registered,
        new DOMException('late', 'TimeoutError'),
      ),
    ).toBe('timeout');
    expect(
      await registry.rejectExchange(registered, new Error(RAW_BODY_MARKER)),
    ).toBe('request_failed');
  });
});

const bodySchema = z.object({
  redirect_uris: z.array(z.string()),
  token_endpoint_auth_method: z.string(),
  grant_types: z.array(z.string()),
  response_types: z.array(z.string()),
  client_name: z.string(),
  application_type: z.string(),
});

function submittedBody(send: Mock<McpFetchFunction>) {
  const body = send.mock.calls[0]?.[1]?.body;

  return bodySchema.parse(JSON.parse(isString(body) ? body : ''));
}

describe('the submitted registration', () => {
  it('names the grants, response types and client', async () => {
    const { resolveClient, send } = setup();

    await resolveClient();

    expect(submittedBody(send)).toStrictEqual({
      redirect_uris: [REDIRECT],
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      client_name: 'Stead',
      application_type: 'web',
    });
  });

  it.each([
    [undefined, 'client_secret_basic'],
    [['client_secret_basic', 'none'], 'none'],
    [['client_secret_basic'], 'client_secret_basic'],
    [['client_secret_post', 'client_secret_basic'], 'client_secret_basic'],
    [['client_secret_post'], 'client_secret_post'],
  ])('asks for the method of %j: %s', async (supported, method) => {
    const { resolveClient, send } = setup({
      answer: () =>
        registrationResponse({
          client_id: 'c',
          redirect_uris: [REDIRECT],
          client_secret:
            method === 'none' ? undefined : 'registered-secret-0123456789',
          token_endpoint_auth_method: method,
        }),
    });

    await resolveClient(
      metadata({ token_endpoint_auth_methods_supported: supported }),
    );

    expect(submittedBody(send).token_endpoint_auth_method).toBe(method);
  });
});

describe('the recorded method', () => {
  const withSecret = (method: string) => () =>
    registrationResponse({
      client_id: 'c',
      redirect_uris: [REDIRECT],
      client_secret: 'registered-secret-0123456789',
      token_endpoint_auth_method: method,
    });

  it('takes the method the server answered over the one asked for', async () => {
    const { resolveClient } = setup({
      answer: withSecret('client_secret_post'),
    });

    expect(await resolveClient()).toMatchObject({
      tokenEndpointAuthMethod: 'client_secret_post',
    });
  });

  it('accepts client_secret_basic', async () => {
    const { resolveClient } = setup({
      answer: withSecret('client_secret_basic'),
    });

    expect(await resolveClient()).toMatchObject({
      tokenEndpointAuthMethod: 'client_secret_basic',
    });
  });

  it('refuses a method it does not know', async () => {
    const { resolveClient } = setup({ answer: withSecret('private_key_jwt') });

    expect(await failureOf(resolveClient())).toMatchObject({
      reason: 'invalid_response',
    });
  });

  it('records a public client when the answer names no method and holds no secret', async () => {
    const { resolveClient, current } = setup();

    // No method list: the request asks for client_secret_basic. A minimal
    // server answers with the client id alone, so no secret method can work.
    const client = await resolveClient(
      metadata({ token_endpoint_auth_methods_supported: undefined }),
    );

    expect(client).toMatchObject({
      clientId: 'registered-1',
      tokenEndpointAuthMethod: 'none',
    });
    expect(client).not.toHaveProperty('clientSecret');
    expect(current()).toMatchObject({ tokenEndpointAuthMethod: 'none' });
  });

  it('keeps the requested method when the answer names none but holds a secret', async () => {
    const { resolveClient } = setup({
      answer: () =>
        registrationResponse({
          client_id: 'c',
          redirect_uris: [REDIRECT],
          client_secret: 'registered-secret-0123456789',
        }),
    });

    expect(
      await resolveClient(
        metadata({ token_endpoint_auth_methods_supported: undefined }),
      ),
    ).toMatchObject({
      tokenEndpointAuthMethod: 'client_secret_basic',
      clientSecret: 'registered-secret-0123456789',
    });
  });

  it('refuses a confidential method without a secret', async () => {
    const { resolveClient } = setup({
      answer: () =>
        registrationResponse({
          client_id: 'c',
          redirect_uris: [REDIRECT],
          token_endpoint_auth_method: 'client_secret_basic',
        }),
    });

    expect(await failureOf(resolveClient())).toMatchObject({
      reason: 'invalid_response',
    });
  });

  it('stores a public client without a secret key', async () => {
    const { resolveClient, current } = setup();

    const client = await resolveClient();

    expect(current()).toStrictEqual({
      id: 'row-registered-1',
      version: 1,
      clientId: 'registered-1',
      redirectUri: REDIRECT,
      tokenEndpointAuthMethod: 'none',
    });
    expect(client).toStrictEqual({
      source: 'registered',
      clientId: 'registered-1',
      tokenEndpointAuthMethod: 'none',
      redirectUri: REDIRECT,
      registration: { id: 'row-registered-1', version: 1 },
    });
  });
});

describe('the configured clients', () => {
  it('picks the client of the matching issuer', async () => {
    const { resolveClient } = setup({
      settings: {
        clients: [
          { ...configured, issuer: 'https://other.example', clientId: 'other' },
          configured,
        ],
      },
    });

    expect(await resolveClient()).toMatchObject({ clientId: 'configured-1' });
  });

  it('matches the issuer exactly: another spelling is not that client', async () => {
    const { resolveClient } = setup({
      settings: { clients: [{ ...configured, issuer: `${ISSUER}/` }] },
    });

    expect(await resolveClient()).toMatchObject({ source: 'registered' });
  });

  it('accepts a configured redirect URI that matches', async () => {
    const { resolveClient } = setup({
      settings: { clients: [{ ...configured, redirectUri: REDIRECT }] },
    });

    expect(await resolveClient()).toMatchObject({
      source: 'configured',
      redirectUri: REDIRECT,
    });
  });

  it('presents a public configured client without a secret key', async () => {
    const { resolveClient } = setup({
      settings: {
        clients: [
          {
            issuer: ISSUER,
            clientId: 'public-1',
            tokenEndpointAuthMethod: 'none',
          },
        ],
      },
    });

    expect(await resolveClient()).toStrictEqual({
      source: 'configured',
      clientId: 'public-1',
      tokenEndpointAuthMethod: 'none',
      redirectUri: REDIRECT,
    });
  });
});

describe('isPublicHttpsOrigin', () => {
  it('refuses the cloud metadata host name', async () => {
    expect(
      await isPublicHttpsOrigin(
        'https://metadata.google.internal',
        resolveTo(PUBLIC_ADDRESS),
      ),
    ).toBe(false);
  });

  it('refuses a host that does not resolve', async () => {
    expect(await isPublicHttpsOrigin(ORIGIN, () => Promise.resolve([]))).toBe(
      false,
    );
  });

  it('accepts a public address', async () => {
    expect(await isPublicHttpsOrigin(ORIGIN, resolveTo(PUBLIC_ADDRESS))).toBe(
      true,
    );
  });
});

describe('refusingRedirects', () => {
  const answerWith = (status: number) =>
    vi.fn<McpFetchFunction>(() =>
      Promise.resolve(new Response(status === 204 ? null : 'ok', { status })),
    );

  it('sends the method, headers, string body and signal it was given', async () => {
    const send = answerWith(200);
    const signal = new AbortController().signal;

    await refusingRedirects(send)('https://auth.example/register', {
      method: 'PUT',
      headers: { 'x-a': 'b' },
      body: 'payload',
      signal,
    });

    const init = send.mock.calls[0]?.[1];

    expect(init?.method).toBe('PUT');
    expect(init?.headers).toStrictEqual({ 'x-a': 'b' });
    expect(init?.body).toBe('payload');
    expect(init?.signal).toBe(signal);
  });

  it('posts when no method is given', async () => {
    const send = answerWith(200);

    await refusingRedirects(send)('https://auth.example/register');

    expect(send.mock.calls[0]?.[1]?.method).toBe('POST');
    expect(send.mock.calls[0]?.[1]?.signal).toBeUndefined();
  });

  it.each([300, 301, 307, 399])('refuses status %d', async (status) => {
    expect(
      await failureOf(
        refusingRedirects(answerWith(status))('https://a.example'),
      ),
    ).toMatchObject({ reason: 'redirect_refused' });
  });

  it.each([200, 204, 299, 400])('passes status %d', async (status) => {
    const answer = await refusingRedirects(answerWith(status))(
      'https://a.example',
    );

    expect(answer.status).toBe(status);
  });
});

describe('a registration that loses the lock', () => {
  function busyRegistry(
    found: McpClientRegistration | undefined,
    error: unknown,
  ) {
    const find = vi.fn(() => Promise.resolve(found));

    const registry = new McpClientRegistry({
      store: {
        find,
        withLock: vi.fn().mockRejectedValue(error),
        delete: () => Promise.resolve(true),
      },
      settings: { clients: [], clientMetadataDocument: false },
      webOrigin: ORIGIN,
      resolve: resolveTo(PUBLIC_ADDRESS),
    });

    return {
      find,
      resolve: () =>
        registry.resolveClient({
          issuer: ISSUER,
          metadata: metadata(),
          fetch: vi.fn<McpFetchFunction>(),
        }),
    };
  }

  const row: McpClientRegistration = {
    id: 'row-1',
    version: 2,
    clientId: 'written-by-first',
    redirectUri: REDIRECT,
    tokenEndpointAuthMethod: 'none',
  };

  it('reads the row the first caller wrote', async () => {
    const { resolve, find } = busyRegistry(row, new McpRegistrationBusyError());

    expect(await resolve()).toMatchObject({
      clientId: 'written-by-first',
      registration: { id: 'row-1', version: 2 },
    });
    expect(find).toHaveBeenCalledWith(ISSUER);
  });

  it('fails with a retry reason when the row is another redirect URI', async () => {
    const { resolve } = busyRegistry(
      { ...row, redirectUri: 'https://old.example/oauth/mcp/callback' },
      new McpRegistrationBusyError(),
    );

    expect(await failureOf(resolve())).toMatchObject({
      reason: 'registration_busy',
    });
  });

  it('fails with a retry reason when no row exists', async () => {
    const { resolve } = busyRegistry(undefined, new McpRegistrationBusyError());

    expect(await failureOf(resolve())).toMatchObject({
      reason: 'registration_busy',
    });
  });

  it('does not read the store for another failure', async () => {
    const { resolve, find } = busyRegistry(row, new Error('boom'));

    expect(await failureOf(resolve())).toMatchObject({
      reason: 'request_failed',
    });
    expect(find).not.toHaveBeenCalled();
  });

  it('logs the class and code of an unexpected error, never its message', async () => {
    const error = vi.spyOn(Logger.prototype, 'error').mockReturnValue();

    const { resolve } = busyRegistry(
      row,
      Object.assign(new RangeError(`leak ${RAW_BODY_MARKER}`), {
        code: '23514',
      }),
    );

    expect(await failureOf(resolve())).toMatchObject({
      reason: 'request_failed',
    });
    expect(error).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledWith(expect.stringContaining('RangeError'));
    expect(error).toHaveBeenCalledWith(expect.stringContaining('23514'));
    expect(String(error.mock.calls[0]?.[0])).not.toContain(RAW_BODY_MARKER);
    error.mockRestore();
  });

  it('logs a thrown value that is not an Error', async () => {
    const error = vi.spyOn(Logger.prototype, 'error').mockReturnValue();

    const { resolve } = busyRegistry(row, 'plain text');

    await failureOf(resolve());

    expect(error).toHaveBeenCalledWith('Client registration failed: non-Error');
    error.mockRestore();
  });

  it('logs nothing for a failure with a closed reason', async () => {
    const error = vi.spyOn(Logger.prototype, 'error').mockReturnValue();

    const { resolve } = busyRegistry(row, new McpRegistrationBusyError());

    await failureOf(resolve());

    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });
});
