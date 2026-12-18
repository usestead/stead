import { InstanceConfigError } from '@workspace/config-interpolation';

import { ConfiguredCredentialCollector } from '../configured-credentials';
import type { RawMcpOAuthClient } from '../stead-config';
import { resolveMcpOAuthConfig } from './mcp-oauth';

const SECRET = 'oauth-client-secret-0123456789abcdef-xyz';

function context(env: NodeJS.ProcessEnv = {}) {
  return { env, credentials: new ConfiguredCredentialCollector(env) };
}

function resolve(privateHosts?: Array<string>) {
  return resolveMcpOAuthConfig(
    privateHosts === undefined
      ? { mcpOAuth: {} }
      : { mcpOAuth: { privateHosts } },
    context(),
  );
}

function resolveClients(
  clients: Array<RawMcpOAuthClient>,
  env: NodeJS.ProcessEnv = {},
) {
  const loader = context(env);

  return {
    mcpOAuth: resolveMcpOAuthConfig({ mcpOAuth: { clients } }, loader),
    protectedValues: loader.credentials.snapshot(),
  };
}

describe('mcpOAuth.privateHosts', () => {
  it('defaults to no host', () => {
    expect(resolveMcpOAuthConfig(undefined, context())).toStrictEqual({
      privateHosts: [],
      clientMetadataDocument: true,
      clients: [],
    });
    expect(resolve().privateHosts).toStrictEqual([]);
  });

  it.each([
    ['10.0.0.5', { host: '10.0.0.5' }],
    ['mcp.lan:8443', { host: 'mcp.lan', port: 8443 }],
    ['MCP.LAN', { host: 'mcp.lan' }],
    ['mcp.lan:443', { host: 'mcp.lan', port: 443 }],
    ['[::1]', { host: '::1' }],
    ['[FD00::5]:8443', { host: 'fd00::5', port: 8443 }],
    ['0x7f.1', { host: '127.0.0.1' }],
    ['mcp-1.lan', { host: 'mcp-1.lan' }],
    ['mcp.lan:1', { host: 'mcp.lan', port: 1 }],
    ['mcp.lan:65535', { host: 'mcp.lan', port: 65_535 }],
  ])('parses %s', (entry, expected) => {
    expect(resolve([entry]).privateHosts).toStrictEqual([expected]);
  });

  it.each([
    '',
    '10.0.0.0/8',
    '*.lan',
    'https://mcp.lan',
    'user@mcp.lan',
    'mcp.lan/path',
    'mcp.lan?x',
    'mcp.lan#x',
    'mcp.lan:',
    'mcp.lan:0',
    'mcp.lan:65536',
    'mcp.lan:http',
    '::1',
    '[::1',
    '[::1]:',
    ' mcp.lan',
    'mcp lan',
    '{env:HOST}',
    'mcp%2elan',
    String.raw`mcp\lan`,
    'mcp_lan',
  ])('rejects %j', (entry) => {
    expect(() => resolve([entry])).toThrow(InstanceConfigError);
    expect(() => resolve([entry])).toThrow(/mcpOAuth\.privateHosts\[0\]/u);
  });

  it('keeps the same host on different ports, and with and without a port', () => {
    expect(
      resolve(['mcp.lan:80', 'mcp.lan:443', 'mcp.lan']).privateHosts,
    ).toHaveLength(3);
  });

  it('rejects a repeated entry', () => {
    expect(() => resolve(['mcp.lan', 'MCP.LAN'])).toThrow(/duplicate/u);
  });
});

describe('mcpOAuth.clientMetadataDocument', () => {
  function resolveSwitch(
    value: boolean | string | undefined,
    env: NodeJS.ProcessEnv = {},
  ) {
    return resolveMcpOAuthConfig(
      { mcpOAuth: { clientMetadataDocument: value } },
      context(env),
    ).clientMetadataDocument;
  }

  it.each([true, false])('keeps %s', (value) => {
    expect(resolveSwitch(value)).toBe(value);
  });

  it('defaults to true when absent', () => {
    expect(resolveSwitch(undefined)).toBe(true);
  });

  it.each([
    ['false', false],
    ['true', true],
  ])('resolves a token that yields %s', (text, expected) => {
    expect(resolveSwitch('{env:SWITCH}', { SWITCH: text })).toBe(expected);
  });

  it.each(['yes', '', '1'])('rejects a token that yields %j', (text) => {
    expect(() => resolveSwitch('{env:SWITCH}', { SWITCH: text })).toThrow(
      'mcpOAuth.clientMetadataDocument: must resolve to true or false',
    );
  });
});

describe('mcpOAuth.clients', () => {
  const issuer = 'https://auth.example/';

  it('resolves a public client with no secret', () => {
    expect(
      resolveClients([{ issuer, clientId: 'public' }]).mcpOAuth.clients,
    ).toStrictEqual([
      { issuer, clientId: 'public', tokenEndpointAuthMethod: 'none' },
    ]);
  });

  it('interpolates the secret, defaults to basic, and protects the value', () => {
    const { mcpOAuth, protectedValues } = resolveClients(
      [
        {
          issuer,
          clientId: 'confidential',
          clientSecret: '{env:CLIENT_SECRET}',
          redirectUri: 'https://stead.example/oauth/mcp/callback',
        },
      ],
      { CLIENT_SECRET: SECRET },
    );

    expect(mcpOAuth.clients).toStrictEqual([
      {
        issuer,
        clientId: 'confidential',
        clientSecret: SECRET,
        tokenEndpointAuthMethod: 'client_secret_basic',
        redirectUri: 'https://stead.example/oauth/mcp/callback',
      },
    ]);
    expect(protectedValues).toContain(SECRET);
  });

  it('keeps an explicit method', () => {
    const { mcpOAuth } = resolveClients(
      [
        {
          issuer,
          clientId: 'c',
          clientSecret: '{env:CLIENT_SECRET}',
          tokenEndpointAuthMethod: 'client_secret_post',
        },
      ],
      { CLIENT_SECRET: SECRET },
    );

    expect(mcpOAuth.clients[0]?.tokenEndpointAuthMethod).toBe(
      'client_secret_post',
    );
  });

  it.each([
    ['an http issuer', { issuer: 'http://auth.example', clientId: 'c' }],
    ['an issuer with a fragment', { issuer: `${issuer}#x`, clientId: 'c' }],
    ['no URL', { issuer: 'auth', clientId: 'c' }],
    [
      'a literal secret',
      { issuer, clientId: 'c', clientSecret: 'literal-secret-value' },
    ],
    [
      'a secret with method none',
      {
        issuer,
        clientId: 'c',
        clientSecret: '{env:CLIENT_SECRET}',
        tokenEndpointAuthMethod: 'none',
      },
    ],
    [
      'a method with no secret',
      { issuer, clientId: 'c', tokenEndpointAuthMethod: 'client_secret_post' },
    ],
    [
      'an http redirect URI that is not loopback',
      { issuer, clientId: 'c', redirectUri: 'http://stead.lan/cb' },
    ],
  ] satisfies Array<[string, RawMcpOAuthClient]>)(
    'rejects %s',
    (_label, entry) => {
      expect(() => resolveClients([entry], { CLIENT_SECRET: SECRET })).toThrow(
        /mcpOAuth\.clients\[0\]/u,
      );
    },
  );

  it.each([
    ['a user name', 'https://user@auth.example/'],
    ['a password', 'https://:pw@auth.example/'],
    ['a user name and password', 'https://user:pw@auth.example/'],
    ['a fragment', 'https://auth.example/#x'],
    ['the http scheme', 'http://auth.example/'],
    ['no URL', 'auth.example'],
  ])('rejects an issuer with %s', (_label, value) => {
    expect(() => resolveClients([{ issuer: value, clientId: 'c' }])).toThrow(
      'mcpOAuth.clients[0].issuer: must be an https URL without userinfo or a fragment',
    );
  });

  it.each([
    'https://stead.example/cb',
    'http://localhost:3000/cb',
    'http://127.0.0.1:3000/cb',
    'http://[::1]:3000/cb',
  ])('accepts the redirect URI %s', (redirectUri) => {
    expect(
      resolveClients([{ issuer, clientId: 'c', redirectUri }]).mcpOAuth
        .clients[0]?.redirectUri,
    ).toBe(redirectUri);
  });

  it.each([
    'http://stead.lan/cb',
    'http://localhost.example/cb',
    'ftp://localhost/cb',
    'not a url',
  ])('rejects the redirect URI %s', (redirectUri) => {
    expect(() =>
      resolveClients([{ issuer, clientId: 'c', redirectUri }]),
    ).toThrow('mcpOAuth.clients[0].redirectUri: must be an https URL');
  });

  it.each([
    ['a fragment', 'https://stead.example/cb#x'],
    ['userinfo', 'https://user:pw@stead.example/cb'],
    ['a fragment on loopback', 'http://localhost:3000/cb#x'],
    ['userinfo on loopback', 'http://user@localhost:3000/cb'],
  ])('rejects a redirect URI with %s', (_label, redirectUri) => {
    expect(() =>
      resolveClients([{ issuer, clientId: 'c', redirectUri }]),
    ).toThrow(
      'mcpOAuth.clients[0].redirectUri: must be an https URL (or http on loopback) without userinfo or a fragment',
    );
  });

  it('resolves {env:} in the issuer, client id, and redirect URI', () => {
    const { mcpOAuth, protectedValues } = resolveClients(
      [
        {
          issuer: '{env:ISSUER}',
          clientId: '{env:CLIENT_ID}',
          redirectUri: '{env:REDIRECT}',
        },
      ],
      {
        ISSUER: issuer,
        CLIENT_ID: 'from-env',
        REDIRECT: 'https://stead.example/oauth/mcp/callback',
      },
    );

    expect(mcpOAuth.clients).toStrictEqual([
      {
        issuer,
        clientId: 'from-env',
        tokenEndpointAuthMethod: 'none',
        redirectUri: 'https://stead.example/oauth/mcp/callback',
      },
    ]);
    expect(protectedValues).not.toContain('from-env');
  });

  it('detects a duplicate issuer after resolution', () => {
    expect(() =>
      resolveClients(
        [
          { issuer, clientId: 'a' },
          { issuer: '{env:ISSUER}', clientId: 'b' },
        ],
        { ISSUER: issuer },
      ),
    ).toThrow(
      'mcpOAuth.clients[1]: a client for this issuer is already listed',
    );
  });

  it('validates the resolved issuer and redirect URI', () => {
    expect(() =>
      resolveClients([{ issuer: '{env:ISSUER}', clientId: 'c' }], {
        ISSUER: 'http://auth.example',
      }),
    ).toThrow('mcpOAuth.clients[0].issuer: must be an https URL');
    expect(() =>
      resolveClients(
        [{ issuer, clientId: 'c', redirectUri: '{env:REDIRECT}' }],
        { REDIRECT: 'http://stead.lan/cb' },
      ),
    ).toThrow('mcpOAuth.clients[0].redirectUri: must be an https URL');
  });

  it('rejects a client id that resolves to a blank value', () => {
    expect(() =>
      resolveClients([{ issuer, clientId: '{env:CLIENT_ID}' }], {
        CLIENT_ID: ' ',
      }),
    ).toThrow(
      'mcpOAuth.clients[0].clientId: must resolve to a nonblank string',
    );
  });

  it('rejects a secret that is not a whole-value token', () => {
    expect(() =>
      resolveClients([{ issuer, clientId: 'c', clientSecret: 'a{env:X}' }], {
        X: SECRET,
      }),
    ).toThrow(
      'mcpOAuth.clients[0].clientSecret: must be a whole-value {env:}/{path:} token',
    );
  });

  it('trims the interpolated secret', () => {
    const { mcpOAuth, protectedValues } = resolveClients(
      [{ issuer, clientId: 'c', clientSecret: '{env:CLIENT_SECRET}' }],
      { CLIENT_SECRET: `  ${SECRET}\n` },
    );

    expect(mcpOAuth.clients[0]?.clientSecret).toBe(SECRET);
    expect(protectedValues).toContain(SECRET);
  });

  it('rejects a secret that resolves to a blank value', () => {
    expect(() =>
      resolveClients(
        [{ issuer, clientId: 'c', clientSecret: '{env:CLIENT_SECRET}' }],
        { CLIENT_SECRET: '  \n' },
      ),
    ).toThrow(
      'mcpOAuth.clients[0].clientSecret: must resolve to a nonblank string',
    );
  });

  it('accepts a loopback http redirect URI', () => {
    expect(
      resolveClients([
        { issuer, clientId: 'c', redirectUri: 'http://localhost:3000/cb' },
      ]).mcpOAuth.clients,
    ).toHaveLength(1);
  });

  it('Two clients for one issuer fail startup', () => {
    expect(() =>
      resolveClients([
        { issuer: 'https://auth.example/tenant', clientId: 'a' },
        { issuer: 'https://auth.example/tenant', clientId: 'b' },
      ]),
    ).toThrow(
      'mcpOAuth.clients[1]: a client for this issuer is already listed',
    );
  });

  it('keeps two spellings of an issuer as two clients', () => {
    expect(
      resolveClients([
        { issuer: 'https://auth.example/tenant', clientId: 'a' },
        { issuer: 'https://auth.example/tenant/', clientId: 'b' },
        { issuer: 'https://Auth.example:443/tenant', clientId: 'c' },
      ]).mcpOAuth.clients.map((client) => client.issuer),
    ).toStrictEqual([
      'https://auth.example/tenant',
      'https://auth.example/tenant/',
      'https://Auth.example:443/tenant',
    ]);
  });
});
