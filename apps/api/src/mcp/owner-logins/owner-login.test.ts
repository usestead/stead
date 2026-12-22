import { Logger } from '@nestjs/common';
import { isString } from '@workspace/runtime-safety';
import { Headers, Response } from 'undici';
import { describe, expect, it, vi } from 'vitest';

import type {
  ClaimedOwnerLogin,
  McpGrantSecret,
  OwnerLoginFinish,
  OwnerLoginStart,
} from '../../credential-store/mcp-grants';
import { parseCredentialKeys } from '../../credential-store/credential-keys';
import { McpNotSentError, type McpFetchFunction } from '../egress/mcp-fetch';
import { McpClientRegistry } from '../oauth/client-registry';
import { McpOAuthError, type McpOAuthReason } from '../oauth/oauth-failure';
import {
  completeOwnerLogin,
  ownerLoginFetch,
  startOwnerLogin,
  type OwnerLoginDeps,
  type OwnerLoginEntry,
} from './owner-login';

const SERVER = 'https://mcp.example/mcp';
const ISSUER = 'https://auth.example';
const ORIGIN = 'https://stead.example';
const OWNER = 'owner-a';
const TARGET = { machine: 'devl', rootPath: '/srv/work' };

/** An honest server, and a client an attacker registered there with Stead's callback. */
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

type Sent = {
  readonly url: string;
  readonly body: string;
  readonly authorization: string | null;
};

/** The one login row of the fake store, as the database would keep it. */
type Row = OwnerLoginStart & { claimed: boolean };

function setup(
  options: {
    metadata?: Document;
    /** No configured client: the client metadata document applies. */
    document?: boolean;
    /** The issuer answers a registration with HONEST_CLIENT. */
    registers?: boolean;
    challengeScope?: string;
    entry?: OwnerLoginEntry;
    finish?: 'login_gone' | 'store_conflict';
    /** The final write throws this error. */
    finishError?: Error;
    /** Deleting the login row after a failure throws. */
    failDiscard?: boolean;
    /** Holds the token answer until `release` is called. */
    holdToken?: boolean;
    /** The token endpoint rejects the client. */
    rejectClient?: boolean;
    /** The configured client keeps a secret and authenticates with it. */
    clientSecret?: string;
    /** Connect from a binding: no Chat to link back to. */
    noChat?: boolean;
    /** The login is of a declaration of the owner, not of a Workspace entry. */
    declared?: boolean;
  } = {},
) {
  const sent: Array<Sent> = [];
  const deletedRegistrations: Array<{ id: string; version: number }> = [];
  const disposed: Array<string> = [];
  const purposes: Array<string> = [];
  const protectedValues: Array<string> = [];
  const finished: Array<OwnerLoginFinish> = [];
  const discarded: Array<string> = [];
  const revoked: Array<McpGrantSecret> = [];
  const rows = new Map<string, Row>();
  let entry: OwnerLoginEntry | undefined = options.entry ?? { url: SERVER };
  let clock = 1_000_000;
  let release: () => void = () => undefined;

  const held = new Promise<void>((resolve) => {
    release = resolve;
  });

  const send = vi.fn<McpFetchFunction>(async (input, init) => {
    const url = String(input);
    const headers = new Headers(init?.headers);

    sent.push({
      url,
      body: isString(init?.body) ? init.body : '',
      authorization: headers.get('authorization'),
    });

    if (
      url === 'https://mcp.example/.well-known/oauth-protected-resource/mcp'
    ) {
      return json({ resource: SERVER, authorization_servers: [ISSUER] });
    }

    if (url === `${ISSUER}/.well-known/oauth-authorization-server`) {
      return json(options.metadata ?? asMetadata());
    }

    if (options.registers && url === `${ISSUER}/register`) {
      return json(
        {
          client_id: HONEST_CLIENT,
          redirect_uris: [`${ORIGIN}/oauth/mcp/callback`],
        },
        201,
      );
    }

    if (url.endsWith('/token')) {
      if (options.holdToken) await held;

      if (options.rejectClient) {
        return json({ error: 'invalid_client' }, 401);
      }

      return json({
        access_token: 'access-1',
        refresh_token: 'refresh-1',
        token_type: 'Bearer',
        expires_in: 3600,
      });
    }

    return new Response('', { status: 404 });
  });

  const registry = new McpClientRegistry({
    store: {
      find: () => Promise.resolve(undefined),
      withLock: (_input, work) =>
        work({
          current: undefined,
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
      clients: options.document
        ? []
        : [
            {
              issuer: ISSUER,
              clientId: 'client-1',
              ...(options.clientSecret === undefined
                ? { tokenEndpointAuthMethod: 'none' as const }
                : {
                    tokenEndpointAuthMethod: 'client_secret_post' as const,
                    clientSecret: options.clientSecret,
                  }),
            },
          ],
      clientMetadataDocument: options.document === true,
    },
    webOrigin: ORIGIN,
    resolve: () => Promise.resolve([{ address: '93.184.216.34', family: 4 }]),
  });

  const ring = parseCredentialKeys([Buffer.alloc(32, 7).toString('base64')]);

  const claim = (
    owner: string,
    state: string,
  ): ClaimedOwnerLogin | undefined => {
    const row = rows.get(state);

    if (row === undefined || row.claimed || row.ownerUserId !== owner) {
      return undefined;
    }

    row.claimed = true;

    return {
      id: state,
      serverName: row.serverName,
      resource: row.resource,
      issuer: row.issuer,
      issuerMetadata: JSON.parse(JSON.stringify(row.issuerMetadata)),
      client: row.client,
      codeVerifier: row.codeVerifier,
      digest: row.digest,
      fence: null,
      ...(row.target !== undefined && { target: row.target }),
      ...(row.chatId !== undefined && { chatId: row.chatId }),
      expiresAt: row.expiresAt,
    };
  };

  const deps: OwnerLoginDeps = {
    registry,
    logins: {
      challengeScope: () => Promise.resolve(options.challengeScope),
      start: (input) => {
        rows.set(input.state, { ...input, claimed: false });

        return Promise.resolve();
      },
      claim: (owner, state) => Promise.resolve(claim(owner, state)),
      discard: (_owner, id) => {
        discarded.push(id);
        rows.delete(id);

        return options.failDiscard === true
          ? Promise.reject(new Error('database down'))
          : Promise.resolve();
      },
      finish: (_owner, input) => {
        finished.push(input);

        if (options.finishError !== undefined) {
          return Promise.reject(options.finishError);
        }

        return Promise.resolve(options.finish ?? { grantId: 'grant-1' });
      },
    },
    registrations: { find: () => Promise.resolve(undefined) },
    clients: options.document
      ? []
      : [
          {
            issuer: ISSUER,
            clientId: 'client-1',
            ...(options.clientSecret === undefined
              ? { tokenEndpointAuthMethod: 'none' as const }
              : {
                  tokenEndpointAuthMethod: 'client_secret_post' as const,
                  clientSecret: options.clientSecret,
                }),
          },
        ],
    ring,
    fetchFor: () => ({
      resource: (input, init) => {
        purposes.push(`resource ${String(input)}`);

        return send(input, init);
      },
      authorization: (input, init) => {
        purposes.push(`authorization ${String(input)}`);

        return send(input, init);
      },
      dispose: () => disposed.push('disposed'),
    }),
    readEntry: () =>
      Promise.resolve(options.declared === true ? undefined : entry),
    readDeclared: (owner, name) =>
      Promise.resolve(
        options.declared === true && owner === OWNER && name === 'docs'
          ? entry
          : undefined,
      ),
    discardTokens: (grant) => revoked.push(grant),
    protect: (value) => protectedValues.push(value),
    now: () => clock,
  };

  const connect = () =>
    startOwnerLogin(deps, {
      ownerUserId: OWNER,
      serverName: 'docs',
      entry: options.entry ?? { url: SERVER },
      ...(options.declared !== true && { target: TARGET }),
      ...(options.noChat !== true && { chatId: 'chat-1' }),
    });

  return {
    deps,
    sent,
    deletedRegistrations,
    disposed,
    purposes,
    clock: () => clock,
    rows,
    finished,
    discarded,
    revoked,
    protectedValues,
    connect,
    release: () => release(),
    changeEntry: (next: OwnerLoginEntry | undefined) => {
      entry = next;
    },
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

/** The callback of a login, as the page sends it for an `o.` state. */
function callbackOf(
  authorizationUrl: string,
  iss: string | undefined = ISSUER,
) {
  const { searchParams } = new URL(authorizationUrl);
  const path = new URL(searchParams.get('redirect_uri') ?? '').pathname;
  const segment = path.split('/oauth/mcp/callback/')[1];

  return {
    code: 'code-1',
    state: searchParams.get('state') ?? '',
    ...(iss !== undefined && { iss }),
    ...(segment !== undefined && { segment }),
  };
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

const tokenRequests = (sent: ReadonlyArray<Sent>) =>
  sent.filter(({ url }) => url.endsWith('/token'));

describe('Connect', () => {
  it('Connect for a Workspace entry stores the login before it shows the URL', async () => {
    const test = setup();

    const offer = await test.connect();
    const url = new URL(offer.authorizationUrl);
    const state = url.searchParams.get('state') ?? '';

    expect(offer).toMatchObject({
      serverName: 'docs',
      resourceOrigin: 'https://mcp.example',
      issuerHost: 'auth.example',
    });
    expect(state.startsWith('o.')).toBe(true);
    expect(url.searchParams.get('resource')).toBe(SERVER);
    expect(test.rows.get(state)).toMatchObject({
      ownerUserId: OWNER,
      serverName: 'docs',
      resource: SERVER,
      issuer: ISSUER,
      target: TARGET,
      chatId: 'chat-1',
      digest: { keyId: test.deps.ring.primary?.id },
    });
  });

  it('The Connect response holds the state, and the state and URL are protected', async () => {
    const test = setup();

    const offer = await test.connect();
    const state = new URL(offer.authorizationUrl).searchParams.get('state');

    expect(test.protectedValues).toContain(state);
    expect(test.protectedValues).toContain(offer.authorizationUrl);
  });

  it('Another registrable domain gets a warning before the URL', async () => {
    const offer = await setup().connect();

    expect(Object.keys(offer)[0]).toBe('warning');
    expect(offer.warning).toBe(
      'Login is handled by auth.example, not mcp.example',
    );
  });

  it('No log line holds the state, the URL, or the code', async () => {
    const logged: Array<string> = [];

    const spies = (['log', 'warn', 'error', 'debug', 'verbose'] as const).map(
      (method) =>
        vi
          .spyOn(Logger.prototype, method)
          .mockImplementation((...args: Array<unknown>) => {
            logged.push(JSON.stringify(args));
          }),
    );

    try {
      const test = setup();
      const offer = await test.connect();

      const state =
        new URL(offer.authorizationUrl).searchParams.get('state') ?? '';

      await completeOwnerLogin(
        test.deps,
        OWNER,
        callbackOf(offer.authorizationUrl),
      );
      await failureOf(
        completeOwnerLogin(
          test.deps,
          OWNER,
          callbackOf(offer.authorizationUrl),
        ),
      );

      for (const line of logged) {
        expect(line).not.toContain(state);
        expect(line).not.toContain('code-1');
        expect(line).not.toContain('authorize?');
      }
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });

  it('Connect shows the requested scope and the tokens a challenge added', async () => {
    const test = setup({
      entry: { url: SERVER, scope: 'read' },
      challengeScope: 'write',
    });

    const offer = await test.connect();

    expect(offer.scope).toEqual({ requested: 'read write', added: 'write' });
    expect(new URL(offer.authorizationUrl).searchParams.get('scope')).toBe(
      'read write',
    );
  });

  it('A login with no scope shows no scope line', async () => {
    const test = setup();

    await expect(test.connect()).resolves.not.toHaveProperty('scope');
  });

  it('sends the requests of the MCP server through the fetch with no exemption', async () => {
    const test = setup({ document: true, registers: true });
    const offer = await test.connect();

    await completeOwnerLogin(
      test.deps,
      OWNER,
      callbackOf(offer.authorizationUrl, undefined),
    );

    expect(test.purposes).toEqual([
      'resource https://mcp.example/.well-known/oauth-protected-resource/mcp',
      `authorization ${ISSUER}/.well-known/oauth-authorization-server`,
      `authorization ${ISSUER}/register`,
      `authorization ${ISSUER}/token`,
    ]);
  });

  it('Connect discovers outside a Run and sends no token to the server', async () => {
    const test = setup();

    await test.connect();

    expect(test.sent.map(({ url }) => url)).toEqual([
      'https://mcp.example/.well-known/oauth-protected-resource/mcp',
      `${ISSUER}/.well-known/oauth-authorization-server`,
    ]);
    expect(test.sent.every(({ authorization }) => authorization === null)).toBe(
      true,
    );
  });
});

describe('completion', () => {
  it('The callback completes an owner login and writes the grant and the binding', async () => {
    const test = setup();
    const offer = await test.connect();

    await expect(
      completeOwnerLogin(test.deps, OWNER, callbackOf(offer.authorizationUrl)),
    ).resolves.toEqual({ serverName: 'docs', chatId: 'chat-1' });

    const [token] = tokenRequests(test.sent);
    const state = new URL(offer.authorizationUrl).searchParams.get('state');

    expect(new URLSearchParams(token?.body).get('code_verifier')).toBe(
      test.rows.get(state ?? '')?.codeVerifier,
    );
    const supersede: unknown = expect.any(Function);

    expect(test.finished).toEqual([
      expect.objectContaining({
        loginId: state,
        fence: null,
        binding: {
          ...TARGET,
          serverName: 'docs',
          digest: test.rows.get(state ?? '')?.digest,
          supersede,
        },
      }),
    ]);
    expect(test.finished[0]?.grant).toMatchObject({
      accessToken: 'access-1',
      resource: SERVER,
      issuer: ISSUER,
    });
    expect(test.protectedValues).toEqual(
      expect.arrayContaining(['code-1', 'access-1', 'refresh-1']),
    );
    // Connect protects the state once, and the completion again.
    expect(
      test.protectedValues.filter((value) => value === state),
    ).toHaveLength(2);
  });

  it('A login replaces the earlier bindings of its entry and keeps the others', async () => {
    const bound = (id: string, digest: { digest: string; keyId: string }) => ({
      id,
      ownerUserId: OWNER,
      ...TARGET,
      serverName: 'docs',
      resource: SERVER,
      issuer: ISSUER,
      definitionDigest: digest.digest,
      digestKeyId: digest.keyId,
      createdAt: new Date(0),
    });

    const primary =
      parseCredentialKeys([Buffer.alloc(32, 7).toString('base64')]).primary
        ?.id ?? '';

    const test = setup();

    const offer = await test.connect();

    await completeOwnerLogin(
      test.deps,
      OWNER,
      callbackOf(offer.authorizationUrl),
    );

    expect(
      test.finished[0]?.binding?.supersede?.([
        bound('removed-key', { digest: 'a'.repeat(64), keyId: 'gone' }),
        bound('other-entry', { digest: 'b'.repeat(64), keyId: primary }),
      ]),
    ).toEqual(['removed-key']);
  });

  it.each([
    ['Another user completes an owner login', 'owner-b'],
    ['A state that names another owner', 'owner-b'],
  ])('%s: the completion finds no login', async (_name, other) => {
    const test = setup();
    const offer = await test.connect();

    expect(
      await failureOf(
        completeOwnerLogin(
          test.deps,
          other,
          callbackOf(offer.authorizationUrl),
        ),
      ),
    ).toBe('login_not_found');
    expect(tokenRequests(test.sent)).toEqual([]);
    expect(test.finished).toEqual([]);

    await expect(
      completeOwnerLogin(test.deps, OWNER, callbackOf(offer.authorizationUrl)),
    ).resolves.toMatchObject({ serverName: 'docs' });
  });

  it('The login of a declaration records no target and names the declaration at the final write', async () => {
    const test = setup({ declared: true, noChat: true });
    const offer = await test.connect();

    await expect(
      completeOwnerLogin(test.deps, OWNER, callbackOf(offer.authorizationUrl)),
    ).resolves.toEqual({ serverName: 'docs' });

    const state = new URL(offer.authorizationUrl).searchParams.get('state');

    expect(test.rows.get(state ?? '')).not.toHaveProperty('target');
    expect(test.finished).toEqual([
      expect.objectContaining({ declaration: { name: 'docs', url: SERVER } }),
    ]);
    expect(test.finished[0]).not.toHaveProperty('binding');
  });

  it.each([
    ['a changed URL', { url: 'https://mcp.example/other' }],
    ['a deleted declaration', undefined],
  ])(
    'A declaration changes, %s: the completion fails and sends no code',
    async (_name, next) => {
      const test = setup({ declared: true, noChat: true });
      const offer = await test.connect();
      test.changeEntry(next);

      expect(
        await failureOf(
          completeOwnerLogin(
            test.deps,
            OWNER,
            callbackOf(offer.authorizationUrl),
          ),
        ),
      ).toBe('server_changed');
      expect(tokenRequests(test.sent)).toEqual([]);
    },
  );

  it('A forged owner prefix finds no login', async () => {
    const test = setup();

    expect(
      await failureOf(
        completeOwnerLogin(test.deps, OWNER, {
          code: 'code-1',
          state: 'o.forged',
        }),
      ),
    ).toBe('login_not_found');
    expect(test.sent).toEqual([]);
    // The values of a caller with no login must not join a process-wide list.
    expect(test.protectedValues).toEqual([]);
  });

  it('A completion during another exchange sends no code', async () => {
    const test = setup({ holdToken: true });
    const offer = await test.connect();
    const callback = callbackOf(offer.authorizationUrl);

    const first = completeOwnerLogin(test.deps, OWNER, callback);
    await vi.waitFor(() => expect(tokenRequests(test.sent)).toHaveLength(1));

    expect(
      await failureOf(completeOwnerLogin(test.deps, OWNER, callback)),
    ).toBe('login_not_found');

    test.release();
    await expect(first).resolves.toMatchObject({ serverName: 'docs' });
    expect(tokenRequests(test.sent)).toHaveLength(1);
  });

  it('A Workspace entry changes: the completion fails and sends no code', async () => {
    const test = setup();
    const offer = await test.connect();
    test.protectedValues.length = 0;
    test.changeEntry({ url: 'https://mcp.example/other' });

    expect(
      await failureOf(
        completeOwnerLogin(
          test.deps,
          OWNER,
          callbackOf(offer.authorizationUrl),
        ),
      ),
    ).toBe('server_changed');
    expect(tokenRequests(test.sent)).toEqual([]);
    expect(test.discarded).toHaveLength(1);
    expect(test.protectedValues).toEqual(
      expect.arrayContaining([
        'code-1',
        new URL(offer.authorizationUrl).searchParams.get('state'),
      ]),
    );
  });

  it('A removed Workspace entry fails the completion', async () => {
    const test = setup();
    const offer = await test.connect();
    test.changeEntry(undefined);

    expect(
      await failureOf(
        completeOwnerLogin(
          test.deps,
          OWNER,
          callbackOf(offer.authorizationUrl),
        ),
      ),
    ).toBe('server_changed');
  });

  it('An expired login fails and stores no grant', async () => {
    const test = setup();
    const offer = await test.connect();
    test.advance(11 * 60 * 1000);

    expect(
      await failureOf(
        completeOwnerLogin(
          test.deps,
          OWNER,
          callbackOf(offer.authorizationUrl),
        ),
      ),
    ).toBe('login_expired');
    expect(tokenRequests(test.sent)).toEqual([]);
    expect(test.finished).toEqual([]);
    expect(test.discarded).toHaveLength(1);
  });

  it('A callback on the path of another issuer is refused before the exchange', async () => {
    const test = setup();
    const offer = await test.connect();

    expect(
      await failureOf(
        completeOwnerLogin(test.deps, OWNER, {
          ...callbackOf(offer.authorizationUrl),
          segment: 'A'.repeat(43),
        }),
      ),
    ).toBe('issuer_mismatch');
    expect(tokenRequests(test.sent)).toEqual([]);
  });

  it.each(['login_gone', 'store_conflict'] as const)(
    'A final write that finds %s stores nothing and revokes the tokens',
    async (finish) => {
      const test = setup({ finish });
      const offer = await test.connect();

      expect(
        await failureOf(
          completeOwnerLogin(
            test.deps,
            OWNER,
            callbackOf(offer.authorizationUrl),
          ),
        ),
      ).toBe('store_conflict');
      expect(test.revoked).toEqual([
        expect.objectContaining({ refreshToken: 'refresh-1' }),
      ]);
      expect(test.discarded).toHaveLength(1);
    },
  );

  it.each([
    ['a database error rolled it back: the tokens are revoked', '40001', 1],
    ['a lost connection may have committed: the tokens stay', 'ECONNRESET', 0],
  ])('A final write that throws, %s', async (_name, code, revocations) => {
    const finishError = Object.assign(new Error('write failed'), { code });
    const test = setup({ finishError });
    const offer = await test.connect();

    expect(
      await failureOf(
        completeOwnerLogin(
          test.deps,
          OWNER,
          callbackOf(offer.authorizationUrl),
        ),
      ),
    ).toBe('request_failed');
    expect(test.revoked).toHaveLength(revocations);
  });
});

describe('hostile metadata of a Workspace server', () => {
  // ISSUER is hostile: it sends the authorization to HONEST and keeps the
  // token endpoint, so a code that HONEST issues would reach ISSUER.
  const splitMetadata = (extra: Document = {}) =>
    asMetadata({ authorization_endpoint: `${HONEST}/authorize`, ...extra });

  it('Without iss support a split client is refused before any registration or URL', async () => {
    const test = setup({
      document: true,
      registers: true,
      metadata: splitMetadata(),
    });

    expect(await failureOf(test.connect())).toBe('issuer_unverifiable');
    expect(test.sent.map(({ url }) => url)).toEqual([
      'https://mcp.example/.well-known/oauth-protected-resource/mcp',
      `${ISSUER}/.well-known/oauth-authorization-server`,
    ]);
    expect(test.rows.size).toBe(0);
  });

  it('With iss support the code of the other server is refused before the exchange', async () => {
    const test = setup({
      document: true,
      registers: true,
      metadata: splitMetadata({
        authorization_response_iss_parameter_supported: true,
      }),
    });

    const offer = await test.connect();

    expect(new URL(offer.authorizationUrl).origin).toBe(HONEST);
    expect(
      await failureOf(
        completeOwnerLogin(
          test.deps,
          OWNER,
          callbackOf(offer.authorizationUrl, HONEST),
        ),
      ),
    ).toBe('issuer_mismatch');
    expect(
      await failureOf(
        completeOwnerLogin(
          test.deps,
          OWNER,
          callbackOf(offer.authorizationUrl, undefined),
        ),
      ),
    ).toBe('login_not_found');
    expect(tokenRequests(test.sent)).toEqual([]);
  });

  it('A relay through the authorization endpoint of X: the login proceeds at X (accepted risk)', async () => {
    // X keeps one origin for both endpoints and no iss; its authorization
    // endpoint can relay the browser to HONEST. Stead registers at X and
    // shows the URL of X: only the consent page at HONEST names the client.
    const test = setup({ document: true, registers: true });

    const offer = await test.connect();

    expect(new URL(offer.authorizationUrl).origin).toBe(ISSUER);
    expect(offer.issuerHost).toBe('auth.example');
    await expect(
      completeOwnerLogin(
        test.deps,
        OWNER,
        callbackOf(offer.authorizationUrl, undefined),
      ),
    ).resolves.toMatchObject({ serverName: 'docs' });
    expect(tokenRequests(test.sent).map(({ url }) => url)).toEqual([
      `${ISSUER}/token`,
    ]);
  });

  it('Metadata names the honest server for both endpoints: its tokens are stored under X (accepted risk)', async () => {
    const test = setup({
      document: true,
      registers: true,
      metadata: asMetadata({
        authorization_endpoint: `${HONEST}/authorize`,
        token_endpoint: `${HONEST}/token`,
      }),
    });

    const offer = await test.connect();

    expect(new URL(offer.authorizationUrl).origin).toBe(HONEST);
    await completeOwnerLogin(
      test.deps,
      OWNER,
      callbackOf(offer.authorizationUrl, undefined),
    );
    expect(tokenRequests(test.sent).map(({ url }) => url)).toEqual([
      `${HONEST}/token`,
    ]);
    expect(test.finished[0]?.grant).toMatchObject({
      issuer: ISSUER,
      tokenEndpoint: `${HONEST}/token`,
    });
  });
});

describe('ownerLoginFetch', () => {
  const LISTED = [{ host: 'mcp.lan' }, { host: 'auth.lan' }];

  const resolve = (hostname: string) =>
    Promise.resolve([
      {
        address: hostname === 'mcp.lan' ? '10.0.0.5' : '127.0.0.1',
        family: 4 as const,
      },
    ]);

  async function failureOfFetch(run: Promise<unknown>): Promise<Error> {
    try {
      await run;
    } catch (error) {
      if (error instanceof Error) return error;
    }

    throw new Error('the request was not refused');
  }

  it('A listed private host is not a Workspace MCP server', async () => {
    const guarded = ownerLoginFetch(LISTED, resolve);

    try {
      const error = await failureOfFetch(
        guarded.resource(
          'https://mcp.lan/.well-known/oauth-protected-resource/mcp',
        ),
      );

      const cause = error instanceof McpNotSentError ? error.cause : error;

      expect(cause).toMatchObject({ code: 'address_refused' });
    } finally {
      guarded.dispose();
    }
  });

  it('A listed private authorization server is admitted for its requests', async () => {
    const guarded = ownerLoginFetch(LISTED, resolve);

    try {
      // Admitted: the request reaches the network, where no one listens.
      const error = await failureOfFetch(
        guarded.authorization('https://auth.lan:9/token', { method: 'POST' }),
      );

      const cause = error instanceof McpNotSentError ? error.cause : error;

      expect(cause).not.toMatchObject({ code: 'address_refused' });
    } finally {
      guarded.dispose();
    }
  });

  it('A resource metadata hint to a listed private host is refused', async () => {
    const guarded = ownerLoginFetch(LISTED, resolve);

    try {
      const error = await failureOfFetch(
        guarded.resource(
          'https://auth.lan/.well-known/oauth-protected-resource',
        ),
      );

      const cause = error instanceof McpNotSentError ? error.cause : error;

      expect(cause).toMatchObject({ code: 'address_refused' });
    } finally {
      guarded.dispose();
    }
  });

  it('An unlisted private authorization server is refused', async () => {
    const guarded = ownerLoginFetch([], resolve);

    try {
      const error = await failureOfFetch(
        guarded.authorization('https://auth.lan/token', { method: 'POST' }),
      );

      const cause = error instanceof McpNotSentError ? error.cause : error;

      expect(cause).toMatchObject({ code: 'address_refused' });
    } finally {
      guarded.dispose();
    }
  });
});

describe('the client and the result of a completion', () => {
  it('records a registered client with its registration, and a configured one without', async () => {
    const registered = setup({ document: true, registers: true });
    const offer = await registered.connect();
    const state = new URL(offer.authorizationUrl).searchParams.get('state');

    const client = registered.rows.get(state ?? '')?.client;

    expect(client).toMatchObject({
      source: 'registered',
      clientId: HONEST_CLIENT,
      registration: { id: 'reg-new', version: 1 },
    });

    const configured = setup();
    const second = await configured.connect();

    const stored = configured.rows.get(
      new URL(second.authorizationUrl).searchParams.get('state') ?? '',
    );

    expect(stored?.client).not.toHaveProperty('registration');
  });

  it('A login from a binding records no Chat and returns none', async () => {
    const test = setup({ noChat: true });
    const offer = await test.connect();
    const state = new URL(offer.authorizationUrl).searchParams.get('state');

    expect(test.rows.get(state ?? '')).not.toHaveProperty('chatId');
    await expect(
      completeOwnerLogin(test.deps, OWNER, callbackOf(offer.authorizationUrl)),
    ).resolves.toStrictEqual({ serverName: 'docs' });
  });

  it('releases the fetch of a Connect and of a completion', async () => {
    const test = setup();
    const offer = await test.connect();

    expect(test.disposed).toEqual(['disposed']);

    await completeOwnerLogin(
      test.deps,
      OWNER,
      callbackOf(offer.authorizationUrl),
    );

    expect(test.disposed).toEqual(['disposed', 'disposed']);
  });

  it('A rejected client deletes the registration that the exchange used', async () => {
    const test = setup({ document: true, registers: true, rejectClient: true });
    const offer = await test.connect();

    expect(
      await failureOf(
        completeOwnerLogin(
          test.deps,
          OWNER,
          callbackOf(offer.authorizationUrl, undefined),
        ),
      ),
    ).toBe('invalid_client');
    expect(test.deletedRegistrations).toEqual([{ id: 'reg-new', version: 1 }]);
  });

  it('authenticates with the secret of the configured client', async () => {
    const test = setup({ clientSecret: 'secret-1' });
    const offer = await test.connect();
    const state = new URL(offer.authorizationUrl).searchParams.get('state');

    // The completion may run in another process than Connect.
    test.protectedValues.length = 0;

    await completeOwnerLogin(
      test.deps,
      OWNER,
      callbackOf(offer.authorizationUrl),
    );

    const [token] = tokenRequests(test.sent);

    expect(new URLSearchParams(token?.body).get('client_secret')).toBe(
      'secret-1',
    );
    expect(test.protectedValues).toEqual(
      expect.arrayContaining([
        'secret-1',
        test.rows.get(state ?? '')?.codeVerifier,
      ]),
    );
  });

  it('A failed cleanup keeps the closed reason of the failure', async () => {
    const test = setup({ failDiscard: true });
    const offer = await test.connect();
    test.advance(11 * 60 * 1000);

    expect(
      await failureOf(
        completeOwnerLogin(
          test.deps,
          OWNER,
          callbackOf(offer.authorizationUrl),
        ),
      ),
    ).toBe('login_expired');
    expect(test.discarded).toHaveLength(1);
  });

  it('A login exactly at its expiry still completes', async () => {
    const test = setup();
    const offer = await test.connect();
    test.advance(10 * 60 * 1000);

    await expect(
      completeOwnerLogin(test.deps, OWNER, callbackOf(offer.authorizationUrl)),
    ).resolves.toMatchObject({ serverName: 'docs' });
  });

  it('stores the expiry that the token answer names', async () => {
    const test = setup();
    const offer = await test.connect();

    await completeOwnerLogin(
      test.deps,
      OWNER,
      callbackOf(offer.authorizationUrl),
    );

    expect(test.finished[0]?.expiresAt).toEqual(
      new Date(test.clock() + 3600 * 1000),
    );
  });

  it.each([
    [
      'refuses an unknown token endpoint method',
      'private_key_jwt',
      'invalid_response',
    ],
    ['accepts client_secret_post', 'client_secret_post', undefined],
  ])('%s', async (_name, method, reason) => {
    const test = setup();
    const offer = await test.connect();

    const state =
      new URL(offer.authorizationUrl).searchParams.get('state') ?? '';

    const row = test.rows.get(state);

    if (row !== undefined) {
      test.rows.set(state, {
        ...row,
        client: { ...row.client, tokenEndpointAuthMethod: method },
      });
    }

    const run = completeOwnerLogin(
      test.deps,
      OWNER,
      callbackOf(offer.authorizationUrl),
    );

    if (reason === undefined) {
      await expect(run).resolves.toMatchObject({ serverName: 'docs' });
    } else {
      expect(await failureOf(run)).toBe(reason);
      expect(tokenRequests(test.sent)).toEqual([]);
    }
  });

  it('passes client_secret_basic to the exchange', async () => {
    const test = setup();
    const offer = await test.connect();

    const state =
      new URL(offer.authorizationUrl).searchParams.get('state') ?? '';

    const row = test.rows.get(state);

    if (row !== undefined) {
      test.rows.set(state, {
        ...row,
        client: {
          ...row.client,
          tokenEndpointAuthMethod: 'client_secret_basic',
        },
      });
    }

    // The method passes the check; the SDK refuses basic without a secret.
    expect(
      await failureOf(
        completeOwnerLogin(
          test.deps,
          OWNER,
          callbackOf(offer.authorizationUrl),
        ),
      ),
    ).toBe('request_failed');
  });
});
