import { Request, Response } from 'undici';
import { describe, expect, it, vi } from 'vitest';

import { parseCredentialKeys } from '../../credential-store/credential-keys';
import { configuredCredentials } from '../../instance-config/configured-credentials';
import { BUILT_IN_DEFAULTS } from '../../instance-config/stead-config-defaults';
import type { SteadConfig } from '../../instance-config/stead-config';
import type { McpFetchDeps } from '../egress/mcp-fetch';
import { McpOAuthError } from '../oauth/oauth-failure';
import {
  createMcpCommandDependencies,
  operatorOAuthServers,
  revocationClient,
  type CommandEnvironment,
} from './command-environment';

const KEY = Buffer.alloc(32, 7).toString('base64');

const config = {
  ...BUILT_IN_DEFAULTS,
  mcpServers: {
    docs: {
      type: 'streamable-http',
      url: 'https://mcp.example/mcp',
      oauth: { scope: 'read' },
    },
    plain: { type: 'streamable-http', url: 'https://plain.example/mcp' },
    local: { type: 'stdio', command: 'x' },
  },
  mcpOAuth: {
    ...BUILT_IN_DEFAULTS.mcpOAuth,
    clients: [
      {
        issuer: 'https://auth.example/',
        clientId: 'configured-1',
        clientSecret: 'configured-secret',
        tokenEndpointAuthMethod: 'client_secret_basic' as const,
      },
    ],
  },
} satisfies SteadConfig;

function environment(
  overrides: Partial<CommandEnvironment> = {},
): CommandEnvironment {
  return {
    config,
    // The loader builds a new object on every read.
    reloadConfig: () => ({ ...config }),
    ring: parseCredentialKeys([KEY]),
    grants: {
      summary: () => Promise.resolve(undefined),
      remove: () => Promise.resolve({ deleted: false }),
      save: () => Promise.resolve({ id: 'g1' }),
    },
    registrations: { find: () => Promise.resolve(undefined) },
    // Every host resolves to the metadata address, which admission refuses for every source before any network use.
    resolve: () =>
      Promise.resolve([{ address: '169.254.169.254', family: 4 as const }]),
    lines: (async function* () {})(),
    out: () => undefined,
    err: () => undefined,
    ...overrides,
  };
}

describe('operatorOAuthServers', () => {
  it('lists only the streamable-http entries that have oauth on', () => {
    expect(operatorOAuthServers(config)).toEqual([
      {
        serverId: 'docs',
        transport: 'streamable-http',
        url: 'https://mcp.example/mcp',
        oauth: { scope: 'read' },
      },
    ]);
  });
});

// The SDK type of the metadata does not list this RFC 8414 field.
const withRevocation = {
  issuer: 'https://auth.example',
  authorization_endpoint: 'https://auth.example/authorize',
  token_endpoint: 'https://auth.example/token',
  response_types_supported: ['code'],
  revocation_endpoint: 'https://auth.example/revoke',
};

describe('createMcpCommandDependencies', () => {
  it('digests a definition with the first key, and fails without one', () => {
    const { deps } = createMcpCommandDependencies(environment());
    const [docs] = deps.servers();

    expect(docs && deps.digest(docs)).toMatch(/^[0-9a-f]{64}$/);

    const { deps: keyless } = createMcpCommandDependencies(
      environment({ ring: parseCredentialKeys([]) }),
    );

    expect(() => docs && keyless.digest(docs)).toThrow(McpOAuthError);
  });

  it('discovers through admission: a private address is refused', async () => {
    const { deps, dispose } = createMcpCommandDependencies(environment());
    const [docs] = deps.servers();

    await expect(docs && deps.discover(docs)).rejects.toMatchObject({
      reason: 'address_refused',
    });

    dispose();
    dispose();
  });

  it('protects the login secrets into the configuration that readers consult', async () => {
    const clientSecret = 'registry-client-secret-0123456789';
    const issuer = 'https://auth.example';

    const document = (
      body: Readonly<Record<string, string | ReadonlyArray<string>>>,
    ) =>
      new Response(JSON.stringify(body), {
        headers: { 'content-type': 'application/json' },
      });

    const answer = (url: string): Response => {
      if (
        url === 'https://mcp.example/.well-known/oauth-protected-resource/mcp'
      ) {
        return document({
          resource: 'https://mcp.example/mcp',
          authorization_servers: [issuer],
        });
      }

      if (url === `${issuer}/.well-known/oauth-authorization-server`) {
        return document({
          issuer,
          authorization_endpoint: `${issuer}/authorize`,
          token_endpoint: `${issuer}/token`,
          response_types_supported: ['code'],
          code_challenge_methods_supported: ['S256'],
        });
      }

      return new Response('', { status: 404 });
    };

    const { deps, dispose } = createMcpCommandDependencies(
      environment({
        resolve: () =>
          Promise.resolve([{ address: '93.184.216.34', family: 4 }]),
        fetch: vi.fn<NonNullable<McpFetchDeps['fetch']>>((input) =>
          Promise.resolve(answer(new Request(input).url)),
        ),
        registry: {
          resolveClient: () =>
            Promise.resolve({
              source: 'configured',
              clientId: 'client-1',
              clientSecret,
              tokenEndpointAuthMethod: 'client_secret_basic',
              redirectUri: 'https://stead.example/oauth/mcp/callback',
            }),
          rejectExchange: () => Promise.resolve('request_failed'),
        },
      }),
    );

    const [docs] = deps.servers();
    const login = docs && (await deps.startLogin(docs, 'digest'));

    const state = new URL(login?.offer.authorizationUrl ?? '').searchParams.get(
      'state',
    );

    expect(state).toMatch(/^i\./);
    expect(configuredCredentials(config)).toEqual(
      expect.arrayContaining([state, clientSecret]),
    );

    dispose();
  });

  it('reads the configuration from disk only for the digest check', () => {
    const reloadConfig = vi.fn(() => ({ ...config }));

    const { deps } = createMcpCommandDependencies(
      environment({ reloadConfig }),
    );

    deps.servers();
    expect(reloadConfig).not.toHaveBeenCalled();

    expect(deps.currentServers()).toHaveLength(1);
    expect(reloadConfig).toHaveBeenCalledOnce();
  });

  it('a login needs a client registry', () => {
    const { deps } = createMcpCommandDependencies(environment());
    const [docs] = deps.servers();

    expect(() => docs && deps.startLogin(docs, 'digest')).toThrow(
      'no client registry',
    );
  });

  it('maps a removed grant to what a revocation needs, and none when the key is lost', async () => {
    const grant = {
      accessToken: 'a',
      refreshToken: 'r',
      tokenType: 'Bearer',
      resource: 'https://mcp.example/mcp',
      issuer: 'https://auth.example',
      tokenEndpoint: 'https://auth.example/token',
      clientId: 'c1',
      tokenEndpointAuthMethod: 'none' as const,
    };

    const remove = vi
      .fn()
      .mockResolvedValueOnce({ deleted: true, grant })
      .mockResolvedValueOnce({
        deleted: true,
        grant: { ...grant, refreshToken: undefined },
      })
      .mockResolvedValueOnce({ deleted: true })
      .mockResolvedValueOnce({ deleted: false });

    const { deps } = createMcpCommandDependencies(
      environment({ grants: { ...environment().grants, remove } }),
    );

    const key = { resource: grant.resource, issuer: grant.issuer };

    expect(await deps.grants.remove(key)).toEqual({
      deleted: true,
      grant: {
        clientId: 'c1',
        tokenEndpointAuthMethod: 'none',
        refreshToken: 'r',
      },
    });

    expect(await deps.grants.remove(key)).toEqual({
      deleted: true,
      grant: { clientId: 'c1', tokenEndpointAuthMethod: 'none' },
    });

    expect(await deps.grants.remove(key)).toEqual({ deleted: true });
    expect(await deps.grants.remove(key)).toEqual({ deleted: false });
  });

  it('a revocation to a refused address is not confirmed', async () => {
    const { deps } = createMcpCommandDependencies(environment());
    const [docs] = deps.servers();

    const outcome =
      docs &&
      (await deps.revoke(
        docs,
        {
          resource: 'https://mcp.example/mcp',
          issuer: 'https://auth.example',
          metadata: withRevocation,
        },
        { clientId: 'c1', refreshToken: 'r', tokenEndpointAuthMethod: 'none' },
      ));

    expect(outcome).toBe('failed');
  });
});

describe('revocationClient', () => {
  const grant = { issuer: 'https://auth.example', clientId: 'configured-1' };

  it('uses the secret of the configured client for the issuer', async () => {
    expect(
      await revocationClient(
        environment(),
        config,
        grant,
        'client_secret_basic',
      ),
    ).toEqual({
      clientId: 'configured-1',
      tokenEndpointAuthMethod: 'client_secret_basic',
      clientSecret: 'configured-secret',
    });
  });

  it('does not give the secret of a configured client to another client id', async () => {
    expect(
      await revocationClient(
        environment(),
        config,
        { issuer: 'https://auth.example', clientId: 'someone-else' },
        'none',
      ),
    ).toEqual({ clientId: 'someone-else', tokenEndpointAuthMethod: 'none' });
  });

  it('uses the stored registration only for the same client id', async () => {
    const registrations = {
      find: () =>
        Promise.resolve({
          id: 'r1',
          version: 1,
          clientId: 'registered-1',
          clientSecret: 'registered-secret',
          redirectUri: 'https://stead.example/oauth/mcp/callback',
          tokenEndpointAuthMethod: 'client_secret_post' as const,
        }),
    };

    const env = environment({ registrations });

    expect(
      await revocationClient(
        env,
        config,
        { issuer: 'https://other.example', clientId: 'registered-1' },
        'client_secret_post',
      ),
    ).toEqual({
      clientId: 'registered-1',
      tokenEndpointAuthMethod: 'client_secret_post',
      clientSecret: 'registered-secret',
    });

    expect(
      await revocationClient(
        env,
        config,
        { issuer: 'https://other.example', clientId: 'someone-else' },
        'none',
      ),
    ).toEqual({ clientId: 'someone-else', tokenEndpointAuthMethod: 'none' });
  });
});
