import { describe, expect, it, vi } from 'vitest';

import type { McpGrantSummary } from '../../credential-store/mcp-grants';
import {
  runMcpCommand,
  type McpCommandDependencies,
  type OperatorOAuthServer,
} from './cli-commands';
import type { McpDiscoveryResult } from '../oauth/discovery';
import type { InstallationLogin } from '../oauth/installation-login';
import { McpOAuthError } from '../oauth/oauth-failure';

const DOCS: OperatorOAuthServer = {
  serverId: 'docs',
  transport: 'streamable-http',
  url: 'https://mcp.example/mcp',
  oauth: {},
};

const LOGIN_VALUE = 'VALUE-SECRET-5e2a';

const discovery = {
  resource: 'https://mcp.example/mcp',
  issuer: 'https://auth.example',
  metadata: {
    issuer: 'https://auth.example',
    authorization_endpoint: 'https://auth.example/authorize',
    token_endpoint: 'https://auth.example/token',
    response_types_supported: ['code'],
  },
} satisfies McpDiscoveryResult;

function summary(overrides: Partial<McpGrantSummary> = {}): McpGrantSummary {
  return {
    id: 'g1',
    version: 1,
    resource: discovery.resource,
    issuer: discovery.issuer,
    status: 'active',
    keyConfigured: true,
    expiresAt: new Date('2027-01-01T00:00:00Z'),
    ...overrides,
  };
}

async function* linesOf(...lines: Array<string>) {
  await Promise.resolve();

  for (const line of lines) yield line;
}

function setup(
  overrides: Partial<McpCommandDependencies> = {},
  options: { login?: Partial<InstallationLogin['offer']> } = {},
) {
  const out: Array<string> = [];
  const err: Array<string> = [];

  const complete = vi.fn<InstallationLogin['complete']>(() =>
    Promise.resolve({ resource: discovery.resource, issuer: discovery.issuer }),
  );

  const startLogin = vi.fn<McpCommandDependencies['startLogin']>(() =>
    Promise.resolve({
      offer: {
        authorizationUrl: 'https://auth.example/authorize?state=i.x',
        resourceOrigin: 'https://mcp.example',
        issuerHost: 'auth.example',
        hostsDiffer: false,
        ...options.login,
      },
      complete,
    }),
  );

  const deps: McpCommandDependencies = {
    servers: () => [DOCS],
    currentServers: () => [DOCS],
    digest: (server) => `digest:${server.url}`,
    startLogin,
    discover: () => Promise.resolve(discovery),
    grants: {
      summary: () => Promise.resolve(undefined),
      remove: () => Promise.resolve({ deleted: false }),
    },
    revoke: () => Promise.resolve('confirmed'),
    configuredClients: () => [],
    lines: linesOf(LOGIN_VALUE),
    out: (line) => out.push(line),
    err: (line) => err.push(line),
    ...overrides,
  };

  return { deps, out, err, startLogin, complete };
}

describe('mcp login', () => {
  it('The operator completes the login', async () => {
    const { deps, out, complete, startLogin } = setup();

    expect(await runMcpCommand(['login', 'docs'], deps)).toBe(0);
    expect(startLogin).toHaveBeenCalledWith(
      DOCS,
      'digest:https://mcp.example/mcp',
    );
    expect(complete).toHaveBeenCalledOnce();
    expect(complete.mock.calls[0]?.[0]).toBe(LOGIN_VALUE);
    expect(out.join('\n')).toContain('Grant for docs stored.');
  });

  it('shows the server name, the resource origin, the issuer host and the URL', async () => {
    const { deps, out } = setup();

    await runMcpCommand(['login', 'docs'], deps);

    const text = out.join('\n');
    expect(text).toContain('Server: docs');
    expect(text).toContain(
      'Resource origin (receives the token): https://mcp.example',
    );
    expect(text).toContain('Issuer host: auth.example');
    expect(text).toContain('https://auth.example/authorize?state=i.x');
    expect(text).not.toContain('WARNING');
    expect(out).toContain(
      'Then paste the completion value that the callback page shows, and press Enter.',
    );
  });

  it('shows the scope that the URL requests, apart from the tokens a server challenge added, before the URL', async () => {
    const { deps, out } = setup(
      {},
      { login: { scope: { requested: 'read write', added: 'write' } } },
    );

    await runMcpCommand(['login', 'docs'], deps);

    const line =
      "Requested scope: read write (added by the server's last challenge: write)";

    expect(out).toContain(line);
    expect(out.indexOf(line)).toBeLessThan(
      out.findIndex((text) => text.includes('https://auth.example/authorize')),
    );
  });

  it('shows the requested scope alone when no challenge added one, and nothing without a scope', async () => {
    const withScope = setup(
      {},
      { login: { scope: { requested: 'read', added: '' } } },
    );

    await runMcpCommand(['login', 'docs'], withScope.deps);
    expect(withScope.out).toContain('Requested scope: read');
    expect(withScope.out.join('\n')).not.toContain('added by');

    const none = setup();

    await runMcpCommand(['login', 'docs'], none.deps);
    expect(none.out.join('\n')).not.toContain('Requested scope');
  });

  it('The hosts differ: the command flags it', async () => {
    const { deps, out } = setup({}, { login: { hostsDiffer: true } });

    await runMcpCommand(['login', 'docs'], deps);

    expect(out.join('\n')).toContain(
      'WARNING: the resource host and the issuer host differ',
    );
  });

  it('Login for an unknown server fails and starts nothing', async () => {
    const { deps, err, startLogin } = setup();

    expect(await runMcpCommand(['login', 'nope'], deps)).toBe(1);
    expect(err.join('\n')).toContain(
      'No operator server named nope has oauth on.',
    );
    expect(startLogin).not.toHaveBeenCalled();
  });

  it('reads the configuration from disk again when the value arrives', async () => {
    let url = DOCS.url;

    const { deps, complete } = setup({
      currentServers: () => [{ ...DOCS, url }],
      digest: (server) => `digest:${server.url}`,
    });

    complete.mockImplementation((_value, currentDigest) => {
      url = 'https://mcp.example/other';

      return Promise.resolve({ resource: currentDigest(), issuer: '' });
    });

    await runMcpCommand(['login', 'docs'], deps);

    await expect(complete.mock.results[0]?.value).resolves.toEqual({
      resource: 'digest:https://mcp.example/other',
      issuer: '',
    });
  });

  it('treats a removed entry as a changed definition', async () => {
    let present = true;

    const { deps, complete } = setup({
      currentServers: () => (present ? [DOCS] : []),
    });

    complete.mockImplementation((_value, currentDigest) => {
      present = false;

      return Promise.resolve({ resource: currentDigest(), issuer: '' });
    });

    await runMcpCommand(['login', 'docs'], deps);

    await expect(complete.mock.results[0]?.value).resolves.toEqual({
      resource: 'removed',
      issuer: '',
    });
  });

  it('fails without a value', async () => {
    const { deps, err, complete } = setup({ lines: linesOf('', '  ') });

    expect(await runMcpCommand(['login', 'docs'], deps)).toBe(1);
    expect(err.join('\n')).toContain('No completion value was received.');
    expect(complete).not.toHaveBeenCalled();
  });

  it('The value is not logged: a refusal prints its closed message only', async () => {
    const { deps, out, err, complete } = setup();
    complete.mockRejectedValue(new McpOAuthError('state_mismatch'));

    expect(await runMcpCommand(['login', 'docs'], deps)).toBe(1);

    const printed = [...out, ...err].join('\n');
    expect(printed).toContain('The completion value belongs to another login.');
    expect(printed).not.toContain(LOGIN_VALUE);
  });

  it('prints no text of an unknown failure', async () => {
    const { deps, err, startLogin } = setup();
    startLogin.mockRejectedValue(new Error(`boom ${LOGIN_VALUE}`));

    expect(await runMcpCommand(['login', 'docs'], deps)).toBe(1);
    expect(err).toEqual(['mcp command failed']);
  });

  it.each([['login'], ['login', 'a', 'b']])(
    'prints usage for %j',
    async (...argv) => {
      const { deps, err } = setup();

      expect(await runMcpCommand(argv.flat(), deps)).toBe(2);
      expect(err[0]).toContain('Usage: mcp');
    },
  );
});

describe('mcp status', () => {
  const statusOf = async (summaryValue: McpGrantSummary | undefined) => {
    const { deps, out } = setup({
      grants: {
        summary: () => Promise.resolve(summaryValue),
        remove: () => Promise.resolve({ deleted: false }),
      },
    });

    await runMcpCommand(['status'], deps);

    return out[0];
  };

  it('Status shows states only', async () => {
    expect(await statusOf(summary())).toBe(
      'docs  active  https://auth.example  2027-01-01T00:00:00.000Z',
    );

    expect(await statusOf(undefined)).toBe(
      'docs  not stored  https://auth.example  -',
    );
  });

  it('shows needs login and key missing', async () => {
    expect(await statusOf(summary({ status: 'needs_login' }))).toContain(
      'needs login',
    );
    expect(await statusOf(summary({ keyConfigured: false }))).toContain(
      'key missing',
    );
  });

  it('reports a discovery failure by its closed reason', async () => {
    const { deps, out } = setup({
      discover: () => Promise.reject(new McpOAuthError('address_refused')),
    });

    expect(await runMcpCommand(['status'], deps)).toBe(0);
    expect(out).toEqual(['docs  discovery failed (address_refused)  -  -']);
  });

  it('reports an unknown failure as a failed request, with no text', async () => {
    const { deps, out } = setup({
      discover: () => Promise.reject(new Error('SECRET-TEXT')),
    });

    await runMcpCommand(['status'], deps);

    expect(out.join('')).not.toContain('SECRET');
    expect(out[0]).toContain('request_failed');
  });

  it('A configured client shows its redirect URI', async () => {
    const { deps, out } = setup({
      configuredClients: () => [
        {
          issuer: 'https://auth.example',
          redirectUri: 'https://stead.example/oauth/mcp/callback/seg',
        },
        { issuer: 'https://other.example' },
      ],
    });

    expect(await runMcpCommand(['status'], deps)).toBe(0);
    expect(out.slice(1)).toStrictEqual([
      'Configured client for https://auth.example: register the redirect URI https://stead.example/oauth/mcp/callback/seg',
      'Configured client for https://other.example: register the redirect URI (none: set WEB_ORIGIN to an https origin)',
    ]);

    out.length = 0;
    await runMcpCommand(['status', 'docs'], deps);
    expect(out).toHaveLength(1);
  });

  it('lists one named server and refuses an unknown one', async () => {
    const { deps, out, err } = setup();

    expect(await runMcpCommand(['status', 'docs'], deps)).toBe(0);
    expect(out).toHaveLength(1);
    expect(await runMcpCommand(['status', 'nope'], deps)).toBe(1);
    expect(err[0]).toContain('nope');
    expect(await runMcpCommand(['status', 'a', 'b'], deps)).toBe(2);
  });
});

describe('mcp disconnect', () => {
  const grant = {
    clientId: 'c1',
    tokenEndpointAuthMethod: 'none' as const,
    refreshToken: 'refresh-1',
  };

  const withRemoval = (
    removed: Awaited<ReturnType<McpCommandDependencies['grants']['remove']>>,
    revoke: McpCommandDependencies['revoke'] = () =>
      Promise.resolve('confirmed'),
  ) =>
    setup({
      grants: {
        summary: () => Promise.resolve(undefined),
        remove: () => Promise.resolve(removed),
      },
      revoke,
    });

  it('deletes and confirms revocation', async () => {
    const { deps, out } = withRemoval({ deleted: true, grant });

    expect(await runMcpCommand(['disconnect', 'docs'], deps)).toBe(0);
    expect(out).toEqual(['Grant for docs deleted.', 'Revocation confirmed.']);
  });

  it('reports a grant that is not stored', async () => {
    const { deps, out } = withRemoval({ deleted: false });

    expect(await runMcpCommand(['disconnect', 'docs'], deps)).toBe(0);
    expect(out).toEqual(['Grant for docs not stored.']);
  });

  it('MCP disconnect after a lost key deletes and reports revocation was not attempted', async () => {
    const revoke = vi.fn<McpCommandDependencies['revoke']>();
    const { deps, out } = withRemoval({ deleted: true }, revoke);

    expect(await runMcpCommand(['disconnect', 'docs'], deps)).toBe(0);

    expect(out).toEqual([
      'Grant for docs deleted.',
      'Revocation was not attempted: the key that encrypted it is not configured.',
    ]);

    expect(revoke).not.toHaveBeenCalled();
  });

  it('does not attempt revocation without a refresh token', async () => {
    const { refreshToken: _omitted, ...withoutToken } = grant;
    const revoke = vi.fn<McpCommandDependencies['revoke']>();

    const { deps, out } = withRemoval(
      { deleted: true, grant: withoutToken },
      revoke,
    );

    await runMcpCommand(['disconnect', 'docs'], deps);

    expect(out[1]).toBe(
      'Revocation was not attempted: the grant has no refresh token.',
    );
    expect(revoke).not.toHaveBeenCalled();
  });

  it('Revocation fails: the grant is deleted and the failure is reported apart', async () => {
    const { deps, out } = withRemoval({ deleted: true, grant }, () =>
      Promise.resolve('failed'),
    );

    expect(await runMcpCommand(['disconnect', 'docs'], deps)).toBe(1);
    expect(out).toEqual([
      'Grant for docs deleted.',
      'Revocation not confirmed.',
    ]);
  });

  it('reports an authorization server with no revocation endpoint', async () => {
    const { deps, out } = withRemoval({ deleted: true, grant }, () =>
      Promise.resolve('not_listed'),
    );

    expect(await runMcpCommand(['disconnect', 'docs'], deps)).toBe(0);
    expect(out[1]).toBe(
      'The authorization server lists no revocation endpoint.',
    );
  });

  it('refuses an unknown server and a wrong argument count', async () => {
    const { deps, err } = setup();

    expect(await runMcpCommand(['disconnect', 'nope'], deps)).toBe(1);
    expect(err[0]).toContain('nope');
    expect(await runMcpCommand(['disconnect'], deps)).toBe(2);
    expect(await runMcpCommand(['frobnicate'], deps)).toBe(2);
  });
});
