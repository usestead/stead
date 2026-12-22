import { Headers, Response, type fetch as undiciFetch } from 'undici';
import { describe, expect, it, vi, type Mock } from 'vitest';

import { grantSecret } from '../../testing/mcp-grant-fixtures';
import {
  createMcpFetch,
  McpNotSentError,
  type McpFetchFunction,
} from '../egress/mcp-fetch';
import { mcpGrantExchange } from './grant-exchange';
import type { RevocationClient } from './revocation';

const NOW = Date.parse('2026-12-18T00:00:00Z');
const NEW_ACCESS = 'access-token-NEWNEWNEWNEW';
const NEW_REFRESH = 'refresh-token-NEWNEWNEWN';

function tokenAnswer(extra: Readonly<Record<string, string | number>> = {}) {
  return new Response(
    JSON.stringify({
      access_token: NEW_ACCESS,
      token_type: 'Bearer',
      expires_in: 3600,
      ...extra,
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
}

function exchangeWith(
  send: McpFetchFunction,
  client: RevocationClient | Error = {
    clientId: 'client-1',
    tokenEndpointAuthMethod: 'none',
  },
  protect = vi.fn<(value: string) => void>(),
) {
  const run = mcpGrantExchange({
    fetch: () => send,
    client: () =>
      client instanceof Error
        ? Promise.reject(client)
        : Promise.resolve(client),
    protect,
    now: () => NOW,
  });

  return {
    run: (grant = grantSecret()) => run(grant),
    protect,
  };
}

async function bodyOf(send: Mock<McpFetchFunction>) {
  const init = send.mock.calls[0]?.[1];

  return {
    params: new URLSearchParams(await new Response(init?.body).text()),
    headers: Object.fromEntries(new Headers(init?.headers)),
  };
}

/** The cause undici's `fetch failed` carries for a socket error. */
function socketError(code: string, syscall = 'connect') {
  return Object.assign(new Error(`${syscall} ${code} 203.0.113.9:443`), {
    code,
    syscall,
  });
}

describe('mcpGrantExchange', () => {
  it('A refresh keeps the resource: it sends the recorded resource, client and token endpoint, and keeps the grant', async () => {
    const send = vi.fn<McpFetchFunction>(() =>
      Promise.resolve(
        tokenAnswer({ refresh_token: NEW_REFRESH, scope: 'read' }),
      ),
    );

    const { run, protect } = exchangeWith(send);

    const result = await run();

    expect(String(send.mock.calls[0]?.[0])).toBe('https://auth.example/token');
    const { params } = await bodyOf(send);
    expect(params.get('grant_type')).toBe('refresh_token');
    expect(params.get('refresh_token')).toBe('refresh-token-BBBBBBBBBBBBBBB');
    expect(params.get('resource')).toBe('https://mcp.example/mcp');
    expect(params.get('client_id')).toBe('client-1');
    expect(result).toStrictEqual({
      outcome: 'refreshed',
      secret: {
        ...grantSecret(),
        accessToken: NEW_ACCESS,
        refreshToken: NEW_REFRESH,
        scope: 'read',
      },
      expiresAt: new Date(NOW + 3_600_000),
      accountLabel: null,
    });
    expect(protect).toHaveBeenCalledWith(NEW_ACCESS);
    expect(protect).toHaveBeenCalledWith(NEW_REFRESH);
  });

  it('An empty scope in a refresh answer keeps the recorded scope', async () => {
    const send = vi.fn<McpFetchFunction>(() =>
      Promise.resolve(tokenAnswer({ refresh_token: NEW_REFRESH, scope: '' })),
    );

    await expect(exchangeWith(send).run()).resolves.toMatchObject({
      outcome: 'refreshed',
      secret: {
        ...grantSecret(),
        accessToken: NEW_ACCESS,
        refreshToken: NEW_REFRESH,
      },
    });
  });

  it('keeps the stored refresh token and no expiry when the answer gives none', async () => {
    const send = vi.fn<McpFetchFunction>(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({ access_token: NEW_ACCESS, token_type: 'Bearer' }),
          { status: 200 },
        ),
      ),
    );

    const result = await exchangeWith(send).run();

    expect(result).toMatchObject({
      outcome: 'refreshed',
      expiresAt: null,
      secret: { refreshToken: 'refresh-token-BBBBBBBBBBBBBBB' },
    });
  });

  it('A refresh uses the recorded method: client_secret_post sends the secret in the body', async () => {
    const send = vi.fn<McpFetchFunction>(() => Promise.resolve(tokenAnswer()));

    const { run } = exchangeWith(send, {
      clientId: 'client-1',
      clientSecret: 'shh-secret-0000000000',
      tokenEndpointAuthMethod: 'client_secret_post',
    });

    await run(grantSecret({ tokenEndpointAuthMethod: 'client_secret_post' }));

    const { params, headers } = await bodyOf(send);
    expect(params.get('client_secret')).toBe('shh-secret-0000000000');
    expect(params.get('client_id')).toBe('client-1');
    expect(headers).not.toHaveProperty('authorization');
  });

  it('A refresh uses the recorded method: client_secret_basic sends the secret in the header', async () => {
    const send = vi.fn<McpFetchFunction>(() => Promise.resolve(tokenAnswer()));

    const { run } = exchangeWith(send, {
      clientId: 'client-1',
      clientSecret: 'shh-secret-0000000000',
      tokenEndpointAuthMethod: 'client_secret_basic',
    });

    await run(grantSecret({ tokenEndpointAuthMethod: 'client_secret_basic' }));

    const { params, headers } = await bodyOf(send);
    expect(headers.authorization).toBe(
      `Basic ${btoa('client-1:shh-secret-0000000000')}`,
    );
    expect(params.has('client_secret')).toBe(false);
    expect(params.has('client_id')).toBe(false);
  });

  it('sends no client secret for a public client', async () => {
    const send = vi.fn<McpFetchFunction>(() => Promise.resolve(tokenAnswer()));

    // A stored secret of another registration must not leak into a `none` client.
    const { run } = exchangeWith(send, {
      clientId: 'client-1',
      clientSecret: 'shh-secret-0000000000',
      tokenEndpointAuthMethod: 'none',
    });

    await expect(run()).resolves.toMatchObject({ outcome: 'refreshed' });

    const { params, headers } = await bodyOf(send);
    expect(params.has('client_secret')).toBe(false);
    expect(headers).not.toHaveProperty('authorization');
  });

  it.each(['client_secret_basic', 'client_secret_post'] as const)(
    'sends nothing when %s has no secret',
    async (method) => {
      const send = vi.fn<McpFetchFunction>();

      const { run } = exchangeWith(send, {
        clientId: 'client-1',
        tokenEndpointAuthMethod: method,
      });

      await expect(
        run(grantSecret({ tokenEndpointAuthMethod: method })),
      ).resolves.toStrictEqual({
        outcome: 'permanent',
        reason: 'client_secret_missing',
      });
      expect(send).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['a percent sequence', 'a%2Fb', 'id:with space', 'id%3Awith+space:a%252Fb'],
    [
      'non-Latin1 characters',
      'sécrét中',
      'client-1',
      'client-1:s%C3%A9cr%C3%A9t%E4%B8%AD',
    ],
  ])(
    'form-encodes the client id and the secret separately for Basic: %s',
    async (_name, secret, clientId, encoded) => {
      const send = vi.fn<McpFetchFunction>(() =>
        Promise.resolve(tokenAnswer()),
      );

      const { run } = exchangeWith(send, {
        clientId,
        clientSecret: secret,
        tokenEndpointAuthMethod: 'client_secret_basic',
      });

      await expect(
        run(grantSecret({ tokenEndpointAuthMethod: 'client_secret_basic' })),
      ).resolves.toMatchObject({ outcome: 'refreshed' });

      expect((await bodyOf(send)).headers.authorization).toBe(
        `Basic ${btoa(encoded)}`,
      );
    },
  );

  it('A refresh of a grant without a refresh token sends nothing', async () => {
    const send = vi.fn<McpFetchFunction>();
    const { refreshToken: _removed, ...bare } = grantSecret();

    await expect(exchangeWith(send).run(bare)).resolves.toStrictEqual({
      outcome: 'permanent',
      reason: 'no_refresh_token',
    });
    expect(send).not.toHaveBeenCalled();
  });

  it('sends nothing when the client lookup fails', async () => {
    const send = vi.fn<McpFetchFunction>();

    await expect(
      exchangeWith(send, new Error('db down')).run(),
    ).resolves.toStrictEqual({ outcome: 'not_sent' });
    expect(send).not.toHaveBeenCalled();
  });

  it('reports a refused address as not sent', async () => {
    const transport = vi.fn<typeof undiciFetch>();

    const guarded = createMcpFetch({
      mode: { kind: 'oauth-request', deadlineMs: 45_000 },
      source: { kind: 'workspace' },
      privateHosts: [],
      resolve: () => Promise.resolve([{ address: '10.0.0.5', family: 4 }]),
      fetch: transport,
    });

    await expect(exchangeWith(guarded.fetch).run()).resolves.toStrictEqual({
      outcome: 'not_sent',
    });
    expect(transport).not.toHaveBeenCalled();
  });

  it.each([
    ['one address', socketError('ECONNREFUSED')],
    [
      'several addresses',
      Object.assign(
        new AggregateError([
          socketError('ECONNREFUSED'),
          socketError('ECONNREFUSED'),
        ]),
        { code: 'ECONNREFUSED' },
      ),
    ],
  ])(
    'reports a refused connection to the token endpoint as not sent: %s',
    async (_name, cause) => {
      const guarded = createMcpFetch({
        mode: { kind: 'oauth-request', deadlineMs: 45_000 },
        source: { kind: 'workspace' },
        privateHosts: [],
        resolve: () =>
          Promise.resolve([{ address: '93.184.216.34', family: 4 }]),
        fetch: vi.fn<typeof undiciFetch>(() =>
          Promise.reject(new TypeError('fetch failed', { cause })),
        ),
      });

      await expect(exchangeWith(guarded.fetch).run()).resolves.toStrictEqual({
        outcome: 'not_sent',
      });
    },
  );

  it.each(['ECONNRESET', 'UND_ERR_SOCKET'])(
    'reports a connection that failed with %s as unknown',
    async (code) => {
      const send = vi.fn<McpFetchFunction>(() =>
        Promise.reject(
          new TypeError('fetch failed', { cause: socketError(code, 'read') }),
        ),
      );

      await expect(exchangeWith(send).run()).resolves.toStrictEqual({
        outcome: 'unknown',
      });
    },
  );

  it('reports an abort before dispatch as not sent, and one in flight as unknown', async () => {
    const guarded = createMcpFetch({
      mode: { kind: 'oauth-request', deadlineMs: 45_000 },
      source: { kind: 'workspace' },
      privateHosts: [],
      resolve: () => Promise.resolve([{ address: '93.184.216.34', family: 4 }]),
      fetch: vi.fn<typeof undiciFetch>(() =>
        Promise.reject(new DOMException('aborted', 'AbortError')),
      ),
    });

    // The request leaves, and the connection is aborted after it.
    await expect(exchangeWith(guarded.fetch).run()).resolves.toStrictEqual({
      outcome: 'unknown',
    });

    // The connection that owned the request is disposed before it leaves.
    guarded.dispose();
    await expect(exchangeWith(guarded.fetch).run()).resolves.toStrictEqual({
      outcome: 'not_sent',
    });
  });

  it('classifies by the per-call wrapper, not by a cause that requests share', async () => {
    const reason = new DOMException('shared', 'AbortError');

    await expect(
      exchangeWith(() => Promise.reject(new McpNotSentError(reason))).run(),
    ).resolves.toStrictEqual({ outcome: 'not_sent' });

    // The same reason object, raised by a request that had left, is unknown.
    await expect(
      exchangeWith(() => Promise.reject(reason)).run(),
    ).resolves.toStrictEqual({ outcome: 'unknown' });
  });

  it('reports an http token endpoint as not sent', async () => {
    const send = vi.fn<McpFetchFunction>();

    await expect(
      exchangeWith(send).run(
        grantSecret({ tokenEndpoint: 'http://auth.example/token' }),
      ),
    ).resolves.toStrictEqual({ outcome: 'not_sent' });
    expect(send).not.toHaveBeenCalled();
  });

  it('An unknown outcome needs a login: a redirect is never followed or resent', async () => {
    const send = vi.fn<McpFetchFunction>(() =>
      Promise.resolve(
        new Response(null, {
          status: 307,
          headers: { location: 'https://auth.example/elsewhere' },
        }),
      ),
    );

    await expect(exchangeWith(send).run()).resolves.toStrictEqual({
      outcome: 'unknown',
    });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('A grant of the old client keeps refreshing with the client id it records', async () => {
    const send = vi.fn<McpFetchFunction>(() => Promise.resolve(tokenAnswer()));

    const { run } = exchangeWith(send, {
      clientId: 'old-client',
      tokenEndpointAuthMethod: 'none',
    });

    await run(grantSecret({ clientId: 'old-client' }));

    expect((await bodyOf(send)).params.get('client_id')).toBe('old-client');
  });

  it.each(['invalid_grant', 'invalid_client', 'unauthorized_client'])(
    'treats %s as permanent',
    async (code) => {
      const send = vi.fn<McpFetchFunction>(() =>
        Promise.resolve(
          new Response(
            JSON.stringify({
              error: code,
              error_description: 'RAW-TEXT-MARKER',
            }),
            { status: 400 },
          ),
        ),
      );

      await expect(exchangeWith(send).run()).resolves.toStrictEqual({
        outcome: 'permanent',
        reason: code,
      });
    },
  );

  it.each([
    ['a 503', () => Promise.resolve(new Response('busy', { status: 503 }))],
    [
      'a server_error',
      () =>
        Promise.resolve(
          new Response(JSON.stringify({ error: 'server_error' }), {
            status: 400,
          }),
        ),
    ],
    [
      'a redirect',
      () =>
        Promise.resolve(
          new Response(null, {
            status: 302,
            headers: { location: 'https://elsewhere.example/' },
          }),
        ),
    ],
    [
      'a malformed answer',
      () => Promise.resolve(new Response('{"nope":1}', { status: 200 })),
    ],
    [
      'a timeout',
      () => Promise.reject(new DOMException('slow', 'TimeoutError')),
    ],
    ['a reset', () => Promise.reject(new TypeError('fetch failed'))],
    [
      'a 500 that names invalid_grant',
      () =>
        Promise.resolve(
          new Response(JSON.stringify({ error: 'invalid_grant' }), {
            status: 500,
          }),
        ),
    ],
    [
      'a lifetime past the last date',
      () => Promise.resolve(tokenAnswer({ expires_in: 10_000_000_000_000 })),
    ],
    [
      'an empty access_token',
      () => Promise.resolve(tokenAnswer({ access_token: '' })),
    ],
    [
      'an empty refresh_token',
      () => Promise.resolve(tokenAnswer({ refresh_token: '' })),
    ],
    [
      'an empty token_type',
      () => Promise.resolve(tokenAnswer({ token_type: '' })),
    ],
  ])('treats %s as an unknown outcome', async (_name, answer) => {
    await expect(
      exchangeWith(vi.fn<McpFetchFunction>(answer)).run(),
    ).resolves.toStrictEqual({
      outcome: 'unknown',
    });
  });
});
