import { isString } from '@workspace/runtime-safety';
import { Headers as UndiciHeaders, Response } from 'undici';
import { describe, expect, it, vi } from 'vitest';

import { McpEgressError, type McpFetchFunction } from '../egress/mcp-fetch';
import { revokeRefreshToken } from './revocation';

const metadata = {
  issuer: 'https://auth.example',
  authorization_endpoint: 'https://auth.example/authorize',
  token_endpoint: 'https://auth.example/token',
  revocation_endpoint: 'https://auth.example/revoke',
  response_types_supported: ['code'],
};

function run(
  client: Parameters<typeof revokeRefreshToken>[0]['client'],
  answer: () => Response | Promise<Response> = () =>
    new Response('', { status: 200 }),
  withEndpoint = true,
) {
  const send = vi.fn<McpFetchFunction>(() => Promise.resolve(answer()));
  const { revocation_endpoint: _unused, ...withoutEndpoint } = metadata;

  const result = revokeRefreshToken({
    metadata: withEndpoint ? metadata : withoutEndpoint,
    refreshToken: 'refresh-1',
    client,
    fetch: send,
  });

  return { result, send };
}

const bodyOf = (send: ReturnType<typeof run>['send']) =>
  new URLSearchParams(
    isString(send.mock.calls[0]?.[1]?.body) ? send.mock.calls[0][1].body : '',
  );

describe('revokeRefreshToken', () => {
  it('asks the endpoint to revoke the refresh token of a public client', async () => {
    const { result, send } = run({
      clientId: 'c1',
      tokenEndpointAuthMethod: 'none',
    });

    expect(await result).toBe('confirmed');
    expect(send.mock.calls[0]?.[0]).toBe('https://auth.example/revoke');
    expect(send.mock.calls[0]?.[1]?.method).toBe('POST');
    expect(bodyOf(send).get('token')).toBe('refresh-1');
    expect(bodyOf(send).get('token_type_hint')).toBe('refresh_token');
    expect(bodyOf(send).get('client_id')).toBe('c1');
  });

  it('sends a basic secret in the header only', async () => {
    const { result, send } = run({
      clientId: 'c1',
      clientSecret: 's1',
      tokenEndpointAuthMethod: 'client_secret_basic',
    });

    await result;

    expect(
      new UndiciHeaders(send.mock.calls[0]?.[1]?.headers).get('authorization'),
    ).toBe(`Basic ${btoa('c1:s1')}`);

    expect(bodyOf(send).has('client_secret')).toBe(false);
    expect(bodyOf(send).has('client_id')).toBe(false);
  });

  it('sends a post secret in the body', async () => {
    const { result, send } = run({
      clientId: 'c1',
      clientSecret: 's1',
      tokenEndpointAuthMethod: 'client_secret_post',
    });

    await result;

    expect(bodyOf(send).get('client_secret')).toBe('s1');
    expect(
      new UndiciHeaders(send.mock.calls[0]?.[1]?.headers).has('authorization'),
    ).toBe(false);
  });

  it('sends nothing when the metadata lists no endpoint', async () => {
    const { result, send } = run(
      { clientId: 'c1', tokenEndpointAuthMethod: 'none' },
      undefined,
      false,
    );

    expect(await result).toBe('not_listed');
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    ['an error status', () => new Response('', { status: 400 })],
    [
      'a redirect',
      () =>
        new Response('', {
          status: 307,
          headers: { location: 'https://x.example/' },
        }),
    ],
    ['a thrown error', () => Promise.reject(new Error('boom'))],
    [
      'a refused address',
      () => Promise.reject(new McpEgressError('address_refused')),
    ],
  ])('reports %s as failed', async (_name, answer) => {
    const { result } = run(
      { clientId: 'c1', tokenEndpointAuthMethod: 'none' },
      answer,
    );

    expect(await result).toBe('failed');
  });

  it('reports failed, and never throws, for a secret that Basic cannot carry', async () => {
    const { result, send } = run({
      clientId: 'c1',
      clientSecret: 'secret-\u20ac',
      tokenEndpointAuthMethod: 'client_secret_basic',
    });

    expect(await result).toBe('failed');
    expect(send).not.toHaveBeenCalled();
  });
});
