import { Request as UndiciRequest, Response } from 'undici';
import { describe, expect, it, vi } from 'vitest';

import { McpEgressError, createMcpFetch } from '../egress/mcp-fetch';
import type { McpEgressSource, McpFetchFunction } from '../egress/mcp-fetch';
import type { McpPrivateHost } from '../../instance-config/stead-config';
import { discoverMcpOAuth } from './discovery';
import { McpOAuthError, type McpOAuthReason } from './oauth-failure';

const SERVER = 'https://mcp.example/mcp';
const ISSUER = 'https://auth.example';
const PUBLIC = '93.184.216.34';

const AS_METADATA = {
  issuer: ISSUER,
  authorization_endpoint: `${ISSUER}/authorize`,
  token_endpoint: `${ISSUER}/token`,
  registration_endpoint: `${ISSUER}/register`,
  response_types_supported: ['code'],
  code_challenge_methods_supported: ['S256'],
};

/** The fields an OpenID Connect document must carry beyond the OAuth ones. */
const OIDC_FIELDS = {
  jwks_uri: `${ISSUER}/jwks`,
  subject_types_supported: ['public'],
  id_token_signing_alg_values_supported: ['RS256'],
};

const PRM = {
  resource: SERVER,
  authorization_servers: [ISSUER],
};

type Document = Readonly<
  Record<string, string | boolean | ReadonlyArray<string>>
>;

const json = (body: Document) =>
  new Response(JSON.stringify(body), {
    headers: { 'content-type': 'application/json' },
  });

type Routes = Record<string, () => Response>;

/** A fake network: the URLs it answers, and a log of every URL asked. */
function network(routes: Routes) {
  const asked: Array<string> = [];

  const send = vi.fn<McpFetchFunction>((input) => {
    const url = String(input);
    asked.push(url);

    return Promise.resolve(
      routes[url]?.() ?? new Response('', { status: 404 }),
    );
  });

  return { send, asked };
}

const STANDARD = {
  'https://mcp.example/.well-known/oauth-protected-resource/mcp': () =>
    json(PRM),
  'https://auth.example/.well-known/oauth-authorization-server': () =>
    json(AS_METADATA),
} satisfies Routes;

async function reasonOf(run: Promise<unknown>): Promise<McpOAuthReason> {
  try {
    await run;
  } catch (error) {
    expect(error).toBeInstanceOf(McpOAuthError);

    return error instanceof McpOAuthError ? error.reason : 'request_failed';
  }

  throw new Error('discovery succeeded');
}

describe('discoverMcpOAuth', () => {
  it('reads the resource metadata and the metadata of the first authorization server', async () => {
    const { send } = network(STANDARD);

    const found = await discoverMcpOAuth({ serverUrl: SERVER, fetch: send });

    expect(found.resource).toBe(SERVER);
    expect(found.issuer).toBe(ISSUER);
    expect(found.metadata.token_endpoint).toBe(`${ISSUER}/token`);
  });

  it('No resource metadata: fails and asks nothing of the server origin', async () => {
    const { send, asked } = network({});

    expect(
      await reasonOf(discoverMcpOAuth({ serverUrl: SERVER, fetch: send })),
    ).toBe('discovery_failed');

    expect(
      asked.some((url) => url.includes('oauth-authorization-server')),
    ).toBe(false);
    expect(
      asked.some((url) =>
        url.startsWith(
          'https://mcp.example/.well-known/oauth-authorization-server',
        ),
      ),
    ).toBe(false);
  });

  it('The resource does not cover the server', async () => {
    const { send, asked } = network({
      ...STANDARD,
      'https://mcp.example/.well-known/oauth-protected-resource/mcp': () =>
        json({ ...PRM, resource: 'https://other.example/mcp' }),
    });

    expect(
      await reasonOf(discoverMcpOAuth({ serverUrl: SERVER, fetch: send })),
    ).toBe('resource_mismatch');

    expect(asked).not.toContain(
      `${ISSUER}/.well-known/oauth-authorization-server`,
    );
  });

  it('The metadata request is refused: no origin fallback', async () => {
    const asked: Array<string> = [];

    const send: McpFetchFunction = (input) => {
      asked.push(String(input));

      return Promise.reject(new McpEgressError('address_refused'));
    };

    expect(
      await reasonOf(discoverMcpOAuth({ serverUrl: SERVER, fetch: send })),
    ).toBe('address_refused');

    expect(asked).toHaveLength(1);
  });

  it('A metadata issuer that differs, also by a trailing slash, is refused', async () => {
    const { send } = network({
      ...STANDARD,
      'https://mcp.example/.well-known/oauth-protected-resource/mcp': () =>
        json({ ...PRM, authorization_servers: [`${ISSUER}/`] }),
      'https://auth.example/.well-known/oauth-authorization-server': () =>
        json(AS_METADATA),
    });

    expect(
      await reasonOf(discoverMcpOAuth({ serverUrl: SERVER, fetch: send })),
    ).toBe('issuer_mismatch');
  });

  it('keeps the revocation endpoint of metadata found through OpenID discovery', async () => {
    const { send } = network({
      'https://mcp.example/.well-known/oauth-protected-resource/mcp': () =>
        json(PRM),
      'https://auth.example/.well-known/openid-configuration': () =>
        json({
          ...AS_METADATA,
          ...OIDC_FIELDS,
          revocation_endpoint: `${ISSUER}/revoke`,
        }),
    });

    const found = await discoverMcpOAuth({ serverUrl: SERVER, fetch: send });

    expect(found.metadata).toMatchObject({
      revocation_endpoint: `${ISSUER}/revoke`,
    });
    expect(found.metadata.token_endpoint).toBe(`${ISSUER}/token`);
  });

  it('refuses an http revocation endpoint of metadata found through OpenID discovery', async () => {
    const { send } = network({
      'https://mcp.example/.well-known/oauth-protected-resource/mcp': () =>
        json(PRM),
      'https://auth.example/.well-known/openid-configuration': () =>
        json({
          ...AS_METADATA,
          ...OIDC_FIELDS,
          revocation_endpoint: 'http://auth.example/r',
        }),
    });

    expect(
      await reasonOf(discoverMcpOAuth({ serverUrl: SERVER, fetch: send })),
    ).toBe('insecure_url');
  });

  it('A server without PKCE support is refused', async () => {
    const { code_challenge_methods_supported: _omitted, ...withoutPkce } =
      AS_METADATA;

    const { send } = network({
      ...STANDARD,
      'https://auth.example/.well-known/oauth-authorization-server': () =>
        json(withoutPkce),
    });

    expect(
      await reasonOf(discoverMcpOAuth({ serverUrl: SERVER, fetch: send })),
    ).toBe('pkce_unsupported');
  });

  it.each([
    'token_endpoint',
    'authorization_endpoint',
    'registration_endpoint',
  ])('Metadata names an http %s', async (field) => {
    const { send } = network({
      ...STANDARD,
      'https://auth.example/.well-known/oauth-authorization-server': () =>
        json({ ...AS_METADATA, [field]: 'http://auth.example/x' }),
    });

    expect(
      await reasonOf(discoverMcpOAuth({ serverUrl: SERVER, fetch: send })),
    ).toBe('insecure_url');
  });

  it('A named authorization server replaces the resource metadata', async () => {
    const { send, asked } = network({
      'https://auth.example/.well-known/oauth-authorization-server': () =>
        json(AS_METADATA),
    });

    const found = await discoverMcpOAuth({
      serverUrl: SERVER,
      authorizationServer: ISSUER,
      fetch: send,
    });

    expect(found.resource).toBe(SERVER);
    expect(asked.some((url) => url.includes('oauth-protected-resource'))).toBe(
      false,
    );
  });

  it('A named issuer is checked against its metadata', async () => {
    const { send } = network({
      'https://auth.example/.well-known/oauth-authorization-server': () =>
        json({ ...AS_METADATA, issuer: 'https://evil.example' }),
    });

    expect(
      await reasonOf(
        discoverMcpOAuth({
          serverUrl: SERVER,
          authorizationServer: ISSUER,
          fetch: send,
        }),
      ),
    ).toBe('issuer_mismatch');
  });

  it('Resource metadata that names no authorization server fails as missing metadata', async () => {
    const { send } = network({
      ...STANDARD,
      'https://mcp.example/.well-known/oauth-protected-resource/mcp': () =>
        json({ resource: SERVER }),
    });

    expect(
      await reasonOf(discoverMcpOAuth({ serverUrl: SERVER, fetch: send })),
    ).toBe('discovery_failed');
  });

  it('A named authorization server over http is refused before any request', async () => {
    const { send, asked } = network({});

    expect(
      await reasonOf(
        discoverMcpOAuth({
          serverUrl: SERVER,
          authorizationServer: 'http://auth.example',
          fetch: send,
        }),
      ),
    ).toBe('insecure_url');

    expect(asked).toEqual([]);
  });

  it('A 401 without a hint is probed once and the metadata is asked for once', async () => {
    const { send, asked } = network({
      [SERVER]: () => new Response('', { status: 401 }),
    });

    expect(
      await reasonOf(discoverMcpOAuth({ serverUrl: SERVER, fetch: send })),
    ).toBe('discovery_failed');

    expect(asked.filter((url) => url === SERVER)).toHaveLength(1);
    expect(
      asked.filter((url) => url.includes('oauth-protected-resource')),
    ).toEqual([
      'https://mcp.example/.well-known/oauth-protected-resource/mcp',
      'https://mcp.example/.well-known/oauth-protected-resource',
    ]);
  });

  it.each([200, 403, 500])(
    'A %i answer steers no metadata fetch, whatever header it carries',
    async (status) => {
      const hint = 'https://mcp.example/steered';

      const { send, asked } = network({
        [SERVER]: () =>
          new Response('', {
            status,
            headers: {
              'www-authenticate': `Bearer resource_metadata="${hint}"`,
            },
          }),
        [hint]: () => json(PRM),
      });

      expect(
        await reasonOf(discoverMcpOAuth({ serverUrl: SERVER, fetch: send })),
      ).toBe('discovery_failed');
      expect(asked).not.toContain(hint);
    },
  );

  it('The probe that asks for the hint is a JSON-RPC ping', async () => {
    const hint = 'https://mcp.example/prm';

    const { send } = network({
      [SERVER]: () =>
        new Response('', {
          status: 401,
          headers: { 'www-authenticate': `Bearer resource_metadata="${hint}"` },
        }),
      [hint]: () => json(PRM),
      'https://auth.example/.well-known/oauth-authorization-server': () =>
        json(AS_METADATA),
    });

    await discoverMcpOAuth({ serverUrl: SERVER, fetch: send });

    const probe = send.mock.calls.find(([url]) => String(url) === SERVER);

    expect(probe?.[1]).toEqual({
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
    });
  });

  it('A non-boolean RFC 9207 flag fails at discovery', async () => {
    const { send } = network({
      ...STANDARD,
      'https://auth.example/.well-known/oauth-authorization-server': () =>
        json({
          ...AS_METADATA,
          authorization_response_iss_parameter_supported: 'true',
        }),
    });

    expect(
      await reasonOf(discoverMcpOAuth({ serverUrl: SERVER, fetch: send })),
    ).toBe('invalid_response');
  });

  it('A boolean RFC 9207 flag is kept', async () => {
    const { send } = network({
      ...STANDARD,
      'https://auth.example/.well-known/oauth-authorization-server': () =>
        json({
          ...AS_METADATA,
          authorization_response_iss_parameter_supported: true,
        }),
    });

    const found = await discoverMcpOAuth({ serverUrl: SERVER, fetch: send });

    expect(found.metadata.authorization_response_iss_parameter_supported).toBe(
      true,
    );
  });

  it('Metadata that holds a body over the limit fails', async () => {
    const { send } = network({
      ...STANDARD,
      'https://auth.example/.well-known/oauth-authorization-server': () =>
        new Response('x'.repeat(300 * 1024)),
    });

    expect(
      await reasonOf(discoverMcpOAuth({ serverUrl: SERVER, fetch: send })),
    ).toBe('response_too_large');
  });
});

/** The admitted fetch with a fake resolver and a fake network behind it. */
function admitted(options: {
  answers: Readonly<Record<string, string>>;
  routes: Routes;
  source?: McpEgressSource;
  privateHosts?: ReadonlyArray<McpPrivateHost>;
}) {
  const net = network(options.routes);

  const guarded = createMcpFetch({
    mode: { kind: 'oauth-request' },
    source: options.source ?? { kind: 'workspace' },
    privateHosts: options.privateHosts ?? [],
    resolve: (host) =>
      Promise.resolve(
        options.answers[host] === undefined
          ? []
          : [{ address: options.answers[host], family: 4 as const }],
      ),
    fetch: (input) => net.send(new UndiciRequest(input).url),
  });

  return { ...net, fetch: guarded.fetch };
}

const challenge = (hint: string) => () =>
  new Response('', {
    status: 401,
    headers: { 'www-authenticate': `Bearer resource_metadata="${hint}"` },
  });

describe('discovery through address admission', () => {
  const answers = { 'mcp.example': PUBLIC, 'auth.example': PUBLIC };

  it('A hint names a private address', async () => {
    const hint = 'https://internal.example/prm';

    const { fetch, asked } = admitted({
      answers: { ...answers, 'internal.example': '10.0.0.5' },
      routes: { [SERVER]: challenge(hint) },
    });

    expect(await reasonOf(discoverMcpOAuth({ serverUrl: SERVER, fetch }))).toBe(
      'address_refused',
    );

    expect(asked).not.toContain(hint);
  });

  it('A hint redirects to a refused address', async () => {
    const hint = 'https://mcp.example/prm';

    const { fetch, asked } = admitted({
      answers: { ...answers, 'loopback.example': '127.0.0.1' },
      routes: {
        [SERVER]: challenge(hint),
        [hint]: () =>
          new Response('', {
            status: 302,
            headers: { location: 'https://loopback.example/prm' },
          }),
      },
    });

    await reasonOf(discoverMcpOAuth({ serverUrl: SERVER, fetch }));

    expect(asked).not.toContain('https://loopback.example/prm');
  });

  it('A hint that answers is used', async () => {
    const hint = 'https://mcp.example/prm';

    const { fetch } = admitted({
      answers,
      routes: {
        [SERVER]: challenge(hint),
        [hint]: () => json(PRM),
        'https://auth.example/.well-known/oauth-authorization-server': () =>
          json(AS_METADATA),
      },
    });

    expect((await discoverMcpOAuth({ serverUrl: SERVER, fetch })).issuer).toBe(
      ISSUER,
    );
  });

  it('A metadata address is refused for an operator server', async () => {
    const { fetch } = admitted({
      answers: { 'mcp.example': '169.254.169.254' },
      routes: {},
      source: { kind: 'operator', serverUrl: SERVER },
    });

    expect(await reasonOf(discoverMcpOAuth({ serverUrl: SERVER, fetch }))).toBe(
      'address_refused',
    );
  });

  it('A private authorization server that the operator named', async () => {
    const privateIssuer = 'https://login.lan';

    const { fetch } = admitted({
      answers: { 'mcp.lan': '10.0.0.4', 'login.lan': '10.0.0.5' },
      routes: {
        'https://login.lan/.well-known/oauth-authorization-server': () =>
          json({
            ...AS_METADATA,
            issuer: privateIssuer,
            token_endpoint: `${privateIssuer}/token`,
            authorization_endpoint: `${privateIssuer}/authorize`,
          }),
      },
      source: {
        kind: 'operator',
        serverUrl: 'https://mcp.lan/mcp',
        authorizationServer: privateIssuer,
      },
    });

    const found = await discoverMcpOAuth({
      serverUrl: 'https://mcp.lan/mcp',
      authorizationServer: privateIssuer,
      fetch,
    });

    expect(found.issuer).toBe(privateIssuer);
  });

  it('An operator server names another private host', async () => {
    const { fetch } = admitted({
      answers: { 'mcp.lan': '10.0.0.4', 'other.lan': '10.0.0.9' },
      routes: {
        'https://mcp.lan/.well-known/oauth-protected-resource/mcp': () =>
          json({
            resource: 'https://mcp.lan/mcp',
            authorization_servers: ['https://other.lan'],
          }),
      },
      source: { kind: 'operator', serverUrl: 'https://mcp.lan/mcp' },
    });

    expect(
      await reasonOf(
        discoverMcpOAuth({ serverUrl: 'https://mcp.lan/mcp', fetch }),
      ),
    ).toBe('address_refused');
  });
});
