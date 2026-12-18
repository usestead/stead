import {
  OAuthError,
  type AuthorizationServerMetadata,
} from '@modelcontextprotocol/client';
import { Response } from 'undici';
import { describe, expect, it, vi } from 'vitest';
import { isString } from '@workspace/runtime-safety';
import { z } from 'zod';

import type {
  McpClientRegistration,
  McpClientRegistrations,
} from '../../credential-store/mcp-client-registrations';
import type { McpOAuthClient } from '../../instance-config/stead-config';
import type { McpFetchFunction } from '../egress/mcp-fetch';
import {
  McpClientRegistry,
  isPublicHttpsOrigin,
  type McpClientRegistryDeps,
} from './client-registry';
import { McpOAuthError } from './oauth-failure';

const ISSUER = 'https://auth.example';
const ORIGIN = 'https://stead.example';
const REDIRECT = `${ORIGIN}/oauth/mcp/callback`;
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
  issuer: `${ISSUER}/`,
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
      metadata({ client_id_metadata_document_supported: true }),
    );

    expect(client).toStrictEqual({
      source: 'document',
      clientId: `${ORIGIN}/oauth/mcp/client.json`,
      tokenEndpointAuthMethod: 'none',
      redirectUri: REDIRECT,
    });
    expect(send).not.toHaveBeenCalled();
    expect(current()).toBeUndefined();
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
    expect(client.redirectUri).toBe('http://localhost:3000/oauth/mcp/callback');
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

  it('A configured client with another registered redirect URI fails with guidance', async () => {
    const { resolveClient } = setup({
      settings: {
        clients: [
          {
            ...configured,
            redirectUri: 'https://old.example/oauth/mcp/callback',
          },
        ],
      },
    });

    expect(await failureOf(resolveClient())).toMatchObject({
      reason: 'configured_redirect_mismatch',
    });
  });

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

  it('keeps a secret that the server returned under the method none', async () => {
    const { resolveClient } = setup({
      answer: () =>
        registrationResponse({
          client_id: 'c3',
          redirect_uris: [REDIRECT],
          client_secret: 'registered-secret-0123456789',
          token_endpoint_auth_method: 'none',
        }),
    });

    // A secret with the method none records basic: the secret is never dropped.
    expect(await resolveClient()).toMatchObject({
      tokenEndpointAuthMethod: 'client_secret_basic',
    });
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
