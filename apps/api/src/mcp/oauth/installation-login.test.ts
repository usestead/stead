import { isString } from '@workspace/runtime-safety';
import { Response } from 'undici';
import { describe, expect, it, vi } from 'vitest';

import type { McpClientRegistration } from '../../credential-store/mcp-client-registrations';
import type {
  McpGrantFence,
  McpGrantSecret,
} from '../../credential-store/mcp-grants';
import type { McpFetchFunction } from '../egress/mcp-fetch';
import { McpClientRegistry } from './client-registry';
import {
  LOGIN_LIFETIME_MS,
  hostsDiffer,
  startInstallationLogin,
  type InstallationLoginDeps,
} from './installation-login';
import { McpOAuthError, type McpOAuthReason } from './oauth-failure';

const SERVER = 'https://mcp.example/mcp';
const ISSUER = 'https://auth.example';
const ORIGIN = 'https://stead.example';

// The unpadded base64url SHA-256 of ISSUER, and of another issuer.
const SEGMENT = 'ZE2J8ayaFIfCkeB3Lk-qemb1r9-rp1zMy8gyNIm2Xq0';

const OTHER_SEGMENT = 'A'.repeat(43);
const BARE_REDIRECT = `${ORIGIN}/oauth/mcp/callback`;
const REDIRECT = `${BARE_REDIRECT}/${SEGMENT}`;
const SECRET_MARKER = 'TOKEN-MARKER-9d41';

/** An honest server, and a client an attacker registered there with Stead's callback for ISSUER. */
const HONEST = 'https://honest.example';
const HONEST_CLIENT = 'client-at-honest';

type Document = Readonly<
  Record<string, string | number | boolean | ReadonlyArray<string>>
>;

const asMetadata = (extra: Document = {}) => ({
  issuer: ISSUER,
  authorization_endpoint: `${ISSUER}/authorize`,
  token_endpoint: `${ISSUER}/token`,
  registration_endpoint: `${ISSUER}/register`,
  response_types_supported: ['code'],
  code_challenge_methods_supported: ['S256'],
  ...extra,
});

const json = (body: Document, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

type Sent = { readonly url: string; readonly body: string };

function setup(
  options: {
    metadata?: Document;
    /** The issuer answers a registration with HONEST_CLIENT, and the store keeps it. */
    registers?: boolean;
    token?: () => Response;
    registration?: McpClientRegistration;
    webOrigin?: string;
    lostSave?: boolean;
    /** The grant row of the key when the login starts; absent, there is none. */
    grant?: { readonly id: string; readonly generation: number };
    /** No configured client: the client metadata document applies. */
    document?: boolean;
    redirectUri?: string;
    challengeScope?: string;
  } = {},
) {
  const sent: Array<Sent> = [];
  const deletedRegistrations: Array<{ id: string; version: number }> = [];
  const protectedValues: Array<string> = [];
  const saved: Array<{ grant: McpGrantSecret; expiresAt: Date | null }> = [];
  let clock = 1_000_000;

  const send = vi.fn<McpFetchFunction>((input, init) => {
    const url = String(input);
    sent.push({ url, body: isString(init?.body) ? init.body : '' });

    if (
      url === 'https://mcp.example/.well-known/oauth-protected-resource/mcp'
    ) {
      return Promise.resolve(
        json({ resource: SERVER, authorization_servers: [ISSUER] }),
      );
    }

    if (url === `${ISSUER}/.well-known/oauth-authorization-server`) {
      return Promise.resolve(json(options.metadata ?? asMetadata()));
    }

    // A registration at the issuer answers with the client id it was told
    // to, as a hostile issuer returns the client of another server.
    if (options.registers && url === `${ISSUER}/register`) {
      return Promise.resolve(
        json({ client_id: HONEST_CLIENT, redirect_uris: [REDIRECT] }, 201),
      );
    }

    if (url === `${ISSUER}/token`) {
      return Promise.resolve(
        options.token?.() ??
          json({
            access_token: 'access-1',
            refresh_token: 'refresh-1',
            token_type: 'Bearer',
            expires_in: 3600,
            scope: 'read',
          }),
      );
    }

    return Promise.resolve(new Response('', { status: 404 }));
  });

  const registry = new McpClientRegistry({
    store: {
      find: () => Promise.resolve(options.registration),
      withLock: (_input, work) =>
        work({
          current: options.registration,
          replace: (client) =>
            options.registers
              ? Promise.resolve({ ...client, id: 'reg-new', version: 1 })
              : Promise.reject(new Error('no registration expected')),
        }),
      delete: (registration) => {
        deletedRegistrations.push(registration);

        return Promise.resolve(true);
      },
    },
    settings: {
      clients:
        options.registration || options.document
          ? []
          : [
              {
                issuer: ISSUER,
                clientId: 'client-1',
                tokenEndpointAuthMethod: 'none',
                ...(options.redirectUri !== undefined && {
                  redirectUri: options.redirectUri,
                }),
              },
            ],
      clientMetadataDocument: options.document === true,
    },
    webOrigin: options.webOrigin ?? ORIGIN,
    resolve: () => Promise.resolve([{ address: '93.184.216.34', family: 4 }]),
  });

  // The grant row of the key, as the fence of McpGrants reads it.
  let stored: McpGrantFence = options.grant ?? null;

  const deps: InstallationLoginDeps = {
    registry,
    grants: {
      challengeScope: () => Promise.resolve(options.challengeScope),
      fence: () => Promise.resolve(stored),
      save: (grant, expiresAt, fence) => {
        if (fence === undefined) throw new Error('the login passed no fence');

        if (
          options.lostSave ||
          JSON.stringify(fence) !== JSON.stringify(stored)
        ) {
          return Promise.resolve(undefined);
        }

        saved.push({ grant, expiresAt });
        stored = { id: 'row-1', generation: (stored?.generation ?? 0) + 1 };

        return Promise.resolve({ id: 'row-1' });
      },
    },
    fetch: send,
    protect: (value) => protectedValues.push(value),
    now: () => clock,
  };

  return {
    deps,
    sent,
    saved,
    deletedRegistrations,
    protectedValues,
    disconnect: () => {
      stored = null;
    },
    advance: (ms: number) => {
      clock += ms;
    },
    start: (oauth: { scope?: string } = {}, digest = 'digest-1') =>
      startInstallationLogin(deps, { url: SERVER, oauth }, digest),
  };
}

const encode = (value: Readonly<Record<string, string>>) =>
  Buffer.from(JSON.stringify(value)).toString('base64url');

/** The callback of a login, as the page would encode it on its redirect URI. */
function callbackFor(
  url: string,
  extra: Readonly<Record<string, string>> = {},
) {
  const { searchParams } = new URL(url);
  const state = searchParams.get('state') ?? '';
  const path = new URL(searchParams.get('redirect_uri') ?? '').pathname;
  const segment = path.split('/oauth/mcp/callback/')[1];

  return encode({
    code: 'code-1',
    state,
    iss: ISSUER,
    ...(segment !== undefined && { segment }),
    ...extra,
  });
}

async function failureOf(run: Promise<unknown>): Promise<McpOAuthReason> {
  try {
    await run;
  } catch (error) {
    expect(error).toBeInstanceOf(McpOAuthError);

    return error instanceof McpOAuthError ? error.reason : 'request_failed';
  }

  throw new Error('the login succeeded');
}

const digestOf = (value: string) => () => value;

describe('start', () => {
  it('The next login asks for the scope of the last challenge', async () => {
    const { start } = setup({ challengeScope: 'write read' });

    const login = await start({ scope: 'read admin' });

    expect(
      new URL(login.offer.authorizationUrl).searchParams.get('scope'),
    ).toBe('read admin write');
  });

  it('offers the scope and names the tokens that only the challenge added', async () => {
    const { start } = setup({ challengeScope: 'write read' });

    const login = await start({ scope: 'read admin' });

    expect(login.offer.scope).toStrictEqual({
      requested: 'read admin write',
      added: 'write',
    });
  });

  it('adds nothing to the offer when no challenge was recorded', async () => {
    const { start } = setup();

    expect((await start({ scope: 'read' })).offer.scope).toStrictEqual({
      requested: 'read',
      added: '',
    });

    expect((await start()).offer.scope).toBeUndefined();
  });

  it('lists every token that only the challenge added, separated by spaces', async () => {
    const { start } = setup({ challengeScope: 'write read audit' });

    const login = await start({ scope: 'read' });

    expect(login.offer.scope).toStrictEqual({
      requested: 'read write audit',
      added: 'write audit',
    });
  });

  it('leaves the scope out of the offer when no scope is requested', async () => {
    const { start } = setup();

    const login = await start();

    expect(Object.hasOwn(login.offer, 'scope')).toBe(false);
  });

  it('asks for the challenge scope alone when the entry sets none', async () => {
    const { start } = setup({ challengeScope: 'write' });

    const login = await start();

    expect(
      new URL(login.offer.authorizationUrl).searchParams.get('scope'),
    ).toBe('write');
  });

  it('builds the authorization URL for the resource, S256 and an i. state, and stores nothing', async () => {
    const { start, saved } = setup();

    const login = await start({ scope: 'read write' });
    const url = new URL(login.offer.authorizationUrl);

    expect(url.origin + url.pathname).toBe(`${ISSUER}/authorize`);
    expect(url.searchParams.get('resource')).toBe(SERVER);
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('redirect_uri')).toBe(REDIRECT);
    expect(url.searchParams.get('scope')).toBe('read write');
    expect(url.searchParams.get('client_id')).toBe('client-1');
    expect(url.searchParams.get('state')).toMatch(/^i\.[A-Za-z0-9_-]{43}$/);
    expect(saved).toEqual([]);
  });

  it('The authorization URL names the origins and flags hosts that differ', async () => {
    const { start } = setup();

    expect((await start()).offer).toMatchObject({
      resourceOrigin: 'https://mcp.example',
      issuerHost: 'auth.example',
      hostsDiffer: true,
    });
  });

  it.each([
    ['mcp.example', 'login.mcp.example', false],
    ['login.example', 'example', false],
    ['a.example', 'a.example', false],
    ['mcp.example', 'login.other.example', true],
    ['badexample', 'example', true],
  ])('hostsDiffer(%s, %s) is %s', (resource, issuer, expected) => {
    expect(hostsDiffer(resource, issuer)).toBe(expected);
  });

  it('An authorization URL with a control character is refused', async () => {
    const { start } = setup();

    expect(await failureOf(start({ scope: 'read\u0001write' }))).toBe(
      'authorization_url_invalid',
    );
  });

  it('An authorization URL over 8 KiB is refused', async () => {
    const { start } = setup();

    expect(await failureOf(start({ scope: 'a'.repeat(9000) }))).toBe(
      'authorization_url_invalid',
    );
  });

  it('A configured client with the bare callback cannot log in: the guidance shows its redirect URI', async () => {
    const { start, sent } = setup({ redirectUri: BARE_REDIRECT });

    await expect(start()).rejects.toMatchObject({
      reason: 'configured_redirect_mismatch',
    });
    await expect(start()).rejects.toThrow(`Register ${REDIRECT} `);
    expect(sent.some(({ url }) => url.endsWith('/authorize'))).toBe(false);
  });

  it('A non-loopback http origin cannot log in', async () => {
    const { start } = setup({ webOrigin: 'http://stead.lan' });

    expect(await failureOf(start())).toBe('redirect_uri_insecure');
  });

  it('A loopback origin can use http', async () => {
    const { start } = setup({ webOrigin: 'http://localhost:3000' });

    const url = new URL((await start()).offer.authorizationUrl);

    expect(url.searchParams.get('redirect_uri')).toBe(
      `http://localhost:3000/oauth/mcp/callback/${SEGMENT}`,
    );
  });

  describe('a registered client whose metadata splits the endpoints (mix-up)', () => {
    // ISSUER is hostile: it sends the authorization to HONEST and keeps the
    // token endpoint, so a code that HONEST issues would reach ISSUER.
    const splitMetadata = (extra: Document = {}) =>
      asMetadata({ authorization_endpoint: `${HONEST}/authorize`, ...extra });

    it('Without iss support the login is refused before any registration or authorization URL', async () => {
      const { start, sent } = setup({
        document: true,
        registers: true,
        metadata: splitMetadata(),
      });

      const run = start();

      await expect(run).rejects.toMatchObject({
        reason: 'issuer_unverifiable',
      });
      await expect(run).rejects.toThrow('mcpOAuth.clients');
      expect(sent.map(({ url }) => url)).toStrictEqual([
        'https://mcp.example/.well-known/oauth-protected-resource/mcp',
        `${ISSUER}/.well-known/oauth-authorization-server`,
      ]);
    });

    it('With iss support the code of the other server is refused before the exchange', async () => {
      const { start, sent, saved } = setup({
        document: true,
        registers: true,
        metadata: splitMetadata({
          authorization_response_iss_parameter_supported: true,
        }),
      });

      const login = await start();
      const url = new URL(login.offer.authorizationUrl);

      expect(url.origin).toBe(HONEST);
      expect(url.searchParams.get('client_id')).toBe(HONEST_CLIENT);

      expect(
        await failureOf(
          login.complete(
            callbackFor(login.offer.authorizationUrl, { iss: HONEST }),
            digestOf('digest-1'),
          ),
        ),
      ).toBe('issuer_mismatch');
      expect(sent.some(({ url: sentUrl }) => sentUrl.endsWith('/token'))).toBe(
        false,
      );
      expect(saved).toEqual([]);
    });
  });
});

describe('complete', () => {
  it('The operator completes the login: the exchange carries the verifier, resource and redirect URI, and the grant is saved', async () => {
    const { start, saved, sent, protectedValues } = setup();
    const login = await start();

    const result = await login.complete(
      callbackFor(login.offer.authorizationUrl),
      digestOf('digest-1'),
    );

    expect(result).toEqual({ resource: SERVER, issuer: ISSUER });

    const exchange = new URLSearchParams(
      sent.find((request) => request.url === `${ISSUER}/token`)?.body,
    );

    expect(exchange.get('grant_type')).toBe('authorization_code');
    expect(exchange.get('code')).toBe('code-1');
    expect(exchange.get('resource')).toBe(SERVER);
    expect(exchange.get('redirect_uri')).toBe(REDIRECT);
    expect(exchange.get('code_verifier')).toMatch(/^[A-Za-z0-9_.~-]{43,128}$/);
    expect(saved).toHaveLength(1);

    expect(saved[0]?.grant).toEqual({
      accessToken: 'access-1',
      refreshToken: 'refresh-1',
      tokenType: 'Bearer',
      scope: 'read',
      resource: SERVER,
      issuer: ISSUER,
      tokenEndpoint: `${ISSUER}/token`,
      clientId: 'client-1',
      tokenEndpointAuthMethod: 'none',
    });

    expect(saved[0]?.expiresAt).toEqual(new Date(1_000_000 + 3_600_000));
    expect(protectedValues).toEqual(
      expect.arrayContaining(['access-1', 'refresh-1', 'code-1']),
    );
  });

  it('A token answer with an empty scope completes the login with no scope', async () => {
    const { start, saved } = setup({
      token: () =>
        json({ access_token: 'access-1', token_type: 'bearer', scope: '' }),
    });

    const login = await start();

    await login.complete(
      callbackFor(login.offer.authorizationUrl),
      digestOf('digest-1'),
    );

    expect(saved).toHaveLength(1);
    expect(saved[0]?.grant).not.toHaveProperty('scope');
  });

  it('A disconnect during the login fails it and stores nothing', async () => {
    const { start, saved, disconnect, sent } = setup({
      grant: { id: 'row-1', generation: 1 },
    });

    const login = await start();
    disconnect();

    expect(
      await failureOf(
        login.complete(
          callbackFor(login.offer.authorizationUrl),
          digestOf('digest-1'),
        ),
      ),
    ).toBe('store_conflict');
    expect(saved).toEqual([]);
    expect(sent.some(({ url }) => url.endsWith('/token'))).toBe(true);
  });

  it('A login that found a grant replaces it when nothing changed', async () => {
    const { start, saved } = setup({ grant: { id: 'row-1', generation: 1 } });

    const login = await start();

    await login.complete(
      callbackFor(login.offer.authorizationUrl),
      digestOf('digest-1'),
    );

    expect(saved).toHaveLength(1);
  });

  it('A grant that lost every write race fails the login', async () => {
    const { start } = setup({ lostSave: true });
    const login = await start();

    expect(
      await failureOf(
        login.complete(
          callbackFor(login.offer.authorizationUrl),
          digestOf('digest-1'),
        ),
      ),
    ).toBe('store_conflict');
  });

  it('A replayed completion fails', async () => {
    const { start, saved } = setup();
    const login = await start();
    const value = callbackFor(login.offer.authorizationUrl);

    await login.complete(value, digestOf('digest-1'));

    expect(await failureOf(login.complete(value, digestOf('digest-1')))).toBe(
      'login_completed',
    );

    expect(saved).toHaveLength(1);
  });

  it('A wrong value is refused, stores nothing, and uses up the login', async () => {
    const { start, saved, sent } = setup();
    const login = await start();

    const wrong = callbackFor(login.offer.authorizationUrl, {
      state: 'i.other',
    });

    expect(await failureOf(login.complete(wrong, digestOf('digest-1')))).toBe(
      'state_mismatch',
    );

    expect(
      await failureOf(
        login.complete(
          callbackFor(login.offer.authorizationUrl),
          digestOf('digest-1'),
        ),
      ),
    ).toBe('login_completed');

    expect(saved).toEqual([]);
    expect(sent.some((request) => request.url === `${ISSUER}/token`)).toBe(
      false,
    );
  });

  it('An expired value is refused', async () => {
    const { start, saved, advance } = setup();
    const login = await start();
    advance(LOGIN_LIFETIME_MS + 1);

    expect(
      await failureOf(
        login.complete(
          callbackFor(login.offer.authorizationUrl),
          digestOf('digest-1'),
        ),
      ),
    ).toBe('login_expired');

    expect(saved).toEqual([]);
  });

  it('The URL changes during a login', async () => {
    const { start, saved } = setup();
    const login = await start();

    expect(
      await failureOf(
        login.complete(
          callbackFor(login.offer.authorizationUrl),
          digestOf('digest-2'),
        ),
      ),
    ).toBe('server_changed');

    expect(saved).toEqual([]);
  });

  it('A different issuer is refused before the code is sent', async () => {
    const { start, sent } = setup();
    const login = await start();

    const value = callbackFor(login.offer.authorizationUrl, {
      iss: 'https://evil.example',
    });

    expect(await failureOf(login.complete(value, digestOf('digest-1')))).toBe(
      'issuer_mismatch',
    );

    expect(sent.some((request) => request.url === `${ISSUER}/token`)).toBe(
      false,
    );
  });

  it.each([
    ['on the path of another issuer', { segment: OTHER_SEGMENT }],
    ['on the bare callback', {}],
  ])(
    'A callback %s is refused before the code is sent',
    async (_name, path) => {
      const { start, sent, saved } = setup();
      const login = await start();

      const state =
        new URL(login.offer.authorizationUrl).searchParams.get('state') ?? '';

      const value = encode({ code: 'code-1', state, iss: ISSUER, ...path });

      expect(await failureOf(login.complete(value, digestOf('digest-1')))).toBe(
        'issuer_mismatch',
      );
      expect(sent.some(({ url }) => url === `${ISSUER}/token`)).toBe(false);
      expect(saved).toEqual([]);
    },
  );

  it('A document client completes on the bare callback and refuses a segment', async () => {
    const metadata = asMetadata({
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
    });

    const bare = setup({ document: true, metadata });
    const login = await bare.start();

    expect(
      new URL(login.offer.authorizationUrl).searchParams.get('redirect_uri'),
    ).toBe(BARE_REDIRECT);
    await login.complete(
      callbackFor(login.offer.authorizationUrl),
      digestOf('digest-1'),
    );
    expect(bare.saved).toHaveLength(1);

    const segmented = setup({ document: true, metadata });
    const second = await segmented.start();

    expect(
      await failureOf(
        second.complete(
          callbackFor(second.offer.authorizationUrl, { segment: SEGMENT }),
          digestOf('digest-1'),
        ),
      ),
    ).toBe('issuer_mismatch');
    expect(segmented.sent.some(({ url }) => url === `${ISSUER}/token`)).toBe(
      false,
    );
  });

  it('A required iss is missing', async () => {
    const { start, sent } = setup({
      metadata: asMetadata({
        authorization_response_iss_parameter_supported: true,
      }),
    });

    const login = await start();

    const state =
      new URL(login.offer.authorizationUrl).searchParams.get('state') ?? '';

    expect(
      await failureOf(
        login.complete(
          encode({ code: 'code-1', state, segment: SEGMENT }),
          digestOf('digest-1'),
        ),
      ),
    ).toBe('iss_required');

    expect(sent.some((request) => request.url === `${ISSUER}/token`)).toBe(
      false,
    );
  });

  it('A non-boolean iss flag fails the login at the start', async () => {
    const { start } = setup({
      metadata: asMetadata({
        authorization_response_iss_parameter_supported: 'true',
      }),
    });

    expect(await failureOf(start())).toBe('invalid_response');
  });

  it('A login without iss completes when the server does not advertise it', async () => {
    const { start, saved } = setup();
    const login = await start();

    const state =
      new URL(login.offer.authorizationUrl).searchParams.get('state') ?? '';

    await login.complete(
      encode({ code: 'code-1', state, segment: SEGMENT }),
      digestOf('digest-1'),
    );

    expect(saved).toHaveLength(1);
  });

  it('A repeated iss and an oversized value are refused', async () => {
    const { start, sent } = setup();
    const login = await start();

    const state =
      new URL(login.offer.authorizationUrl).searchParams.get('state') ?? '';

    const repeated = Buffer.from(
      `{"code":"c","state":"${state}","iss":"${ISSUER}","iss":"${ISSUER}"}`,
    ).toString('base64url');

    expect(
      await failureOf(login.complete(repeated, digestOf('digest-1'))),
    ).toBe('duplicate_iss');

    const second = await start();

    expect(
      await failureOf(
        second.complete(
          encode({ code: 'x'.repeat(9000), state }),
          digestOf('digest-1'),
        ),
      ),
    ).toBe('callback_too_large');

    expect(sent.some((request) => request.url === `${ISSUER}/token`)).toBe(
      false,
    );
  });

  it('A token endpoint redirect is refused and the body is not sent again', async () => {
    const { start, saved, sent } = setup({
      token: () =>
        new Response('', {
          status: 307,
          headers: { location: `${ISSUER}/other` },
        }),
    });

    const login = await start();

    expect(
      await failureOf(
        login.complete(
          callbackFor(login.offer.authorizationUrl),
          digestOf('digest-1'),
        ),
      ),
    ).toBe('redirect_refused');

    expect(saved).toEqual([]);
    expect(
      sent.filter((request) => request.url.endsWith('/token')),
    ).toHaveLength(1);
  });

  it('A raw body is not passed on and a token endpoint error is not logged', async () => {
    const { start, saved } = setup({
      token: () => new Response(`oops ${SECRET_MARKER}`, { status: 500 }),
    });

    const login = await start();

    const run = login.complete(
      callbackFor(login.offer.authorizationUrl),
      digestOf('digest-1'),
    );

    await expect(run).rejects.toThrow(McpOAuthError);
    await expect(run).rejects.not.toThrow(SECRET_MARKER);
    expect(saved).toEqual([]);
  });

  it('The issuer rejects the stored client: the registration is deleted', async () => {
    const registration: McpClientRegistration = {
      id: 'reg-1',
      version: 4,
      clientId: 'registered-1',
      redirectUri: REDIRECT,
      tokenEndpointAuthMethod: 'none',
    };

    const { start, deletedRegistrations, saved } = setup({
      registration,
      token: () => json({ error: 'invalid_client' }, 401),
    });

    const login = await start();

    expect(
      await failureOf(
        login.complete(
          callbackFor(login.offer.authorizationUrl),
          digestOf('digest-1'),
        ),
      ),
    ).toBe('invalid_client');

    expect(deletedRegistrations).toEqual([{ id: 'reg-1', version: 4 }]);
    expect(saved).toEqual([]);
  });
});
