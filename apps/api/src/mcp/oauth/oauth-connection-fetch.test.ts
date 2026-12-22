import { Headers as UndiciHeaders, Response as UndiciResponse } from 'undici';
import { describe, expect, it, vi } from 'vitest';

import { openMcpGrant } from '../../credential-store/storage/credential-cipher';
import { createGrantRepositoryFake } from '../../testing/in-memory-grant-repository';
import {
  GRANT_ISSUER,
  GRANT_RESOURCE,
  grantRing,
  grantSecret,
  seedGrant,
} from '../../testing/mcp-grant-fixtures';
import { grantStoreOver } from '../../testing/mcp-grant-store-fixture';
import type { McpFetchFunction } from '../egress/mcp-fetch';
import {
  McpGrantUnavailableError,
  createOAuthConnectionFetch,
} from './oauth-connection-fetch';

const KEY = { resource: GRANT_RESOURCE, issuer: GRANT_ISSUER };
const OLD = grantSecret().accessToken;
const NEW = 'access-token-REFRESHED000000';

const INITIALIZE = JSON.stringify({
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
});

const CALL = JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call' });

type Script = (request: { auth: string | null; url: string }) => UndiciResponse;

function setup(script: Script, { expiresIn = 3_600_000 } = {}) {
  const repository = createGrantRepositoryFake();
  const lost = vi.fn();

  const sent: Array<{ auth: string | null; url: string }> = [];

  const send = vi.fn<McpFetchFunction>((url, init) => {
    const request = {
      auth: new UndiciHeaders(init?.headers).get('authorization'),
      url: String(url),
    };

    sent.push(request);

    return Promise.resolve(script(request));
  });

  const refreshes: Array<string> = [];

  const refreshFetch = vi.fn<McpFetchFunction>((url) => {
    refreshes.push(String(url));

    return Promise.resolve(
      new UndiciResponse(
        JSON.stringify({
          access_token: NEW,
          token_type: 'Bearer',
          expires_in: 3600,
        }),
        { status: 200 },
      ),
    );
  });

  const { store: access } = grantStoreOver(repository, refreshFetch);

  const fetchOf = createOAuthConnectionFetch({
    send,
    access,
    key: KEY,
    onLostAccess: lost,
  });

  const seed = (secret = grantSecret()) =>
    seedGrant(repository, secret, new Date(repository.clock + expiresIn));

  return { repository, access, lost, send, sent, refreshes, fetchOf, seed };
}

const ok = () =>
  new UndiciResponse('{}', {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });

const unauthorized = () => new UndiciResponse('no', { status: 401 });

const post = (body: string) => ({
  method: 'POST',
  body,
  headers: { 'content-type': 'application/json' },
});

describe('createOAuthConnectionFetch', () => {
  it('A login applies to the next request: the stored token is read on each request', async () => {
    const { repository, seed, fetchOf, sent } = setup(ok);
    const row = await seed();

    await fetchOf(GRANT_RESOURCE, post(INITIALIZE));
    repository.rows.delete(row.id);
    await seed(grantSecret({ accessToken: 'access-token-LOGIN0000000000' }));
    await fetchOf(GRANT_RESOURCE, post(INITIALIZE));

    expect(sent.map((request) => request.auth)).toStrictEqual([
      `Bearer ${OLD}`,
      'Bearer access-token-LOGIN0000000000',
    ]);
  });

  it('refreshes before a request when the token expires within the margin', async () => {
    const { seed, fetchOf, sent, refreshes } = setup(ok, { expiresIn: 60_000 });
    await seed();

    await fetchOf(GRANT_RESOURCE, post(INITIALIZE));

    expect(refreshes).toStrictEqual([`${GRANT_ISSUER}/token`]);
    expect(sent[0]?.auth).toBe(`Bearer ${NEW}`);
  });

  it('sends no token to another origin', async () => {
    const { seed, fetchOf, sent } = setup(ok);
    await seed();

    await fetchOf('https://elsewhere.example/mcp', post(INITIALIZE));

    expect(sent).toStrictEqual([
      { auth: null, url: 'https://elsewhere.example/mcp' },
    ]);
  });

  it('A redirect carries no token: it is returned as it is and nothing goes to its target', async () => {
    const { seed, fetchOf, sent } = setup(
      () =>
        new UndiciResponse(null, {
          status: 302,
          headers: { location: 'https://elsewhere.example/steal' },
        }),
    );

    await seed();

    const response = await fetchOf(GRANT_RESOURCE, post(INITIALIZE));

    expect(response.status).toBe(302);
    expect(sent).toHaveLength(1);
    expect(sent.some((request) => request.url.includes('elsewhere'))).toBe(
      false,
    );
  });

  it('A recovery after one rejection: sends again once with a newer stored token, with no refresh', async () => {
    const peer = grantSecret({ accessToken: 'access-token-PEER00000000000' });
    let first = true;

    const { repository, seed, fetchOf, sent, refreshes } = setup(() => {
      if (!first) return ok();
      first = false;
      // A peer logs in between the read and the answer.
      repository.rows.clear();
      void seed(peer);

      return unauthorized();
    });

    await seed();

    const response = await fetchOf(GRANT_RESOURCE, post(INITIALIZE));

    expect(response.status).toBe(200);
    expect(sent.map((request) => request.auth)).toStrictEqual([
      `Bearer ${OLD}`,
      'Bearer access-token-PEER00000000000',
    ]);
    expect(refreshes).toStrictEqual([]);
  });

  it('A refresh after one rejection: refreshes once and sends again', async () => {
    const { seed, fetchOf, sent, refreshes, lost } = setup((request) =>
      request.auth === `Bearer ${NEW}` ? ok() : unauthorized(),
    );

    await seed();

    const response = await fetchOf(GRANT_RESOURCE, post(INITIALIZE));

    expect(response.status).toBe(200);
    expect(sent.map((request) => request.auth)).toStrictEqual([
      `Bearer ${OLD}`,
      `Bearer ${NEW}`,
    ]);
    expect(refreshes).toHaveLength(1);
    expect(lost).not.toHaveBeenCalled();
  });

  it('A tool call is not sent again after a 401', async () => {
    const { seed, fetchOf, sent, refreshes, lost } = setup(unauthorized);
    await seed();

    const response = await fetchOf(GRANT_RESOURCE, post(CALL));

    expect(response.status).toBe(401);
    expect(sent).toHaveLength(1);
    expect(refreshes).toStrictEqual([]);
    expect(lost).not.toHaveBeenCalled();
  });

  it('A 401 after a refresh needs a login, with no further refresh', async () => {
    const { repository, seed, fetchOf, sent, refreshes, lost } =
      setup(unauthorized);

    const row = await seed();

    const response = await fetchOf(GRANT_RESOURCE, post(INITIALIZE));

    expect(response.status).toBe(401);
    expect(sent).toHaveLength(2);
    expect(refreshes).toHaveLength(1);
    expect(repository.rows.get(row.id)).toMatchObject({
      status: 'needs_login',
      grantGeneration: 1,
    });
    expect(lost).toHaveBeenCalledTimes(1);

    // Nothing refreshes or sends again until the grant changes.
    await expect(
      fetchOf(GRANT_RESOURCE, post(INITIALIZE)),
    ).rejects.toBeInstanceOf(McpGrantUnavailableError);
    expect(refreshes).toHaveLength(1);
    expect(sent).toHaveLength(2);
  });

  it.each([
    ['A login after the failed request read its grant is a change', true],
    ['No login is no change', false],
  ])(
    '%s: the lost-access record holds the grant that request used',
    async (_name, login) => {
      let requests = 0;

      const { repository, access, seed, fetchOf, lost } = setup(() => {
        requests += 1;

        // The retry has read its grant; a login lands before it is rejected.
        if (login && requests === 2) {
          const now = repository.rows.get(row.id);

          void repository.replaceGrant({
            id: row.id,
            expectedVersion: now?.version ?? 0,
            keyId: row.keyId,
            payloadFormat: row.payloadFormat,
            payload: row.payload,
            expiresAt: null,
          });
        }

        return unauthorized();
      });

      const row = await seed();

      await fetchOf(GRANT_RESOURCE, post(INITIALIZE));

      expect(lost).toHaveBeenCalledExactlyOnceWith(`${row.id}:1`);

      const now = await access.fingerprint(GRANT_RESOURCE);

      expect(now === `${row.id}:1`).toBe(!login);
    },
  );

  it.each([
    { name: 'the closing DELETE', init: { method: 'DELETE' } },
    {
      name: 'a discovery',
      init: post(
        JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/list' }),
      ),
    },
  ])(
    'An expired session keeps the login: a second 401 to $name marks nothing',
    async ({ init }) => {
      const { repository, seed, fetchOf, lost, sent, refreshes } =
        setup(unauthorized);

      const row = await seed();

      const response = await fetchOf(GRANT_RESOURCE, {
        ...init,
        headers: { 'mcp-session-id': 'expired-session' },
      });

      expect(response.status).toBe(401);
      expect(sent.map((request) => request.auth)).toStrictEqual([
        `Bearer ${OLD}`,
        `Bearer ${NEW}`,
      ]);
      expect(refreshes).toHaveLength(1);
      expect(lost).not.toHaveBeenCalled();
      expect(repository.rows.get(row.id)?.status).toBe('active');
    },
  );

  it.each([
    { name: 'a request of a session keeps the login', session: true },
    { name: 'a request with no session needs a login', session: false },
  ])('A 401 to a grant with no refresh token: $name', async ({ session }) => {
    const { repository, seed, fetchOf, lost, sent } = setup(unauthorized);
    const { refreshToken: _unused, ...bare } = grantSecret();
    const row = await seed(bare);
    const request = post(INITIALIZE);

    const outcome = await fetchOf(GRANT_RESOURCE, {
      ...request,
      headers: {
        ...request.headers,
        ...(session && { 'mcp-session-id': 'expired-session' }),
      },
    }).then(
      (response) => response.status,
      (error: unknown) => error,
    );

    expect(sent).toHaveLength(1);
    expect(lost).toHaveBeenCalledTimes(session ? 0 : 1);

    if (session) expect(outcome).toBe(401);
    else expect(outcome).toBeInstanceOf(McpGrantUnavailableError);

    expect(repository.rows.get(row.id)?.status).toBe(
      session ? 'active' : 'needs_login',
    );
  });

  it('A request that finds the grant needing a login records the row it read', async () => {
    const { seed, fetchOf, lost, repository, access } = setup(unauthorized);
    const row = await seed();

    await repository.markNeedsLogin({ id: row.id, expectedVersion: 1 });

    await expect(
      fetchOf(GRANT_RESOURCE, post(INITIALIZE)),
    ).rejects.toBeInstanceOf(McpGrantUnavailableError);
    expect(lost).toHaveBeenCalledExactlyOnceWith(`${row.id}:1`);
    await expect(access.fingerprint(GRANT_RESOURCE)).resolves.toBe(
      `${row.id}:1`,
    );
  });

  it('A request that finds no grant records none, so a later login is a change', async () => {
    const { fetchOf, lost } = setup(unauthorized);

    await expect(
      fetchOf(GRANT_RESOURCE, post(INITIALIZE)),
    ).rejects.toBeInstanceOf(McpGrantUnavailableError);
    expect(lost).toHaveBeenCalledExactlyOnceWith('');
  });

  it('A store error while marking a second 401 still reports lost access and answers 401', async () => {
    const { repository, seed, fetchOf, lost } = setup(unauthorized);
    await seed();

    repository.markNeedsLogin = () => Promise.reject(new Error('db down'));

    const response = await fetchOf(GRANT_RESOURCE, post(INITIALIZE));

    expect(response.status).toBe(401);
    expect(lost).toHaveBeenCalledTimes(1);
  });

  it('A newer grant is not marked when a stale request is rejected', async () => {
    let second = false;

    const { repository, seed, fetchOf } = setup((request) => {
      if (request.auth !== `Bearer ${NEW}`) return unauthorized();

      if (!second) {
        second = true;
        const stored = [...repository.rows.values()][0];
        void repository.replaceGrant({
          id: stored.id,
          expectedVersion: stored.version,
          keyId: stored.keyId,
          payloadFormat: stored.payloadFormat,
          payload: stored.payload,
          expiresAt: null,
        });
      }

      return unauthorized();
    });

    const row = await seed();

    await fetchOf(GRANT_RESOURCE, post(INITIALIZE));

    expect(repository.rows.get(row.id)?.status).toBe('active');
  });

  it('A scope challenge starts no refresh, records the scope, and withdraws the server as auth', async () => {
    const challenge = () =>
      new UndiciResponse('no', {
        status: 403,
        headers: {
          'www-authenticate':
            'Bearer error="insufficient_scope", scope="write admin"',
        },
      });

    const { repository, seed, fetchOf, refreshes, lost, sent } =
      setup(challenge);

    const row = await seed();

    const response = await fetchOf(GRANT_RESOURCE, post(CALL));

    expect(response.status).toBe(403);
    expect(refreshes).toStrictEqual([]);
    expect(sent).toHaveLength(1);
    expect(lost).toHaveBeenCalledTimes(1);

    const stored = repository.rows.get(row.id)!;
    expect(stored).toMatchObject({ status: 'active', grantGeneration: 1 });
    expect(openMcpGrant(grantRing, stored, stored).challengeScope).toBe(
      'write admin',
    );
  });

  it('A scope challenge during a peer refresh is not lost access, and the next challenge records the scope', async () => {
    const challenge = () =>
      new UndiciResponse('no', {
        status: 403,
        headers: {
          'www-authenticate':
            'Bearer error="insufficient_scope", scope="write"',
        },
      });

    const { repository, seed, fetchOf, refreshes, lost } = setup(challenge);
    const row = await seed();
    const lease = { id: row.id, version: row.version, owner: 'peer' };

    await repository.takeRefreshLease({ ...lease, leaseMs: 60_000 });
    await fetchOf(GRANT_RESOURCE, post(CALL));

    expect(lost).not.toHaveBeenCalled();
    expect(
      openMcpGrant(grantRing, repository.rows.get(row.id)!, row).challengeScope,
    ).toBeUndefined();

    await repository.releaseRefreshLease(lease);
    await fetchOf(GRANT_RESOURCE, post(CALL));

    const stored = repository.rows.get(row.id)!;
    expect(lost).toHaveBeenCalledTimes(1);
    expect(openMcpGrant(grantRing, stored, stored).challengeScope).toBe(
      'write',
    );
    expect(refreshes).toStrictEqual([]);
  });

  it('A scope challenge on the recovered request records the scope and withdraws the server as auth', async () => {
    const { repository, seed, fetchOf, sent, refreshes, lost } = setup(
      (request) =>
        request.auth === `Bearer ${NEW}`
          ? new UndiciResponse('no', {
              status: 403,
              headers: {
                'www-authenticate':
                  'Bearer error="insufficient_scope", scope="write"',
              },
            })
          : unauthorized(),
    );

    const row = await seed();

    const response = await fetchOf(GRANT_RESOURCE, post(INITIALIZE));

    expect(response.status).toBe(403);
    expect(sent).toHaveLength(2);
    expect(refreshes).toHaveLength(1);
    expect(lost).toHaveBeenCalledTimes(1);

    const stored = repository.rows.get(row.id)!;
    expect(openMcpGrant(grantRing, stored, stored).challengeScope).toBe(
      'write',
    );
  });

  it('A scope challenge whose write fails still withdraws the server', async () => {
    const { repository, seed, fetchOf, lost } = setup(
      () =>
        new UndiciResponse('no', {
          status: 403,
          headers: {
            'www-authenticate':
              'Bearer error="insufficient_scope", scope="write"',
          },
        }),
    );

    await seed();
    repository.replacePayloadWhenIdle = () =>
      Promise.reject(new Error('db down'));

    await fetchOf(GRANT_RESOURCE, post(CALL));

    expect(lost).toHaveBeenCalledTimes(1);
  });

  it('An invalid scope is ignored and the server is still withdrawn', async () => {
    const challenge = () =>
      new UndiciResponse('no', {
        status: 403,
        headers: {
          'www-authenticate': String.raw`Bearer error="insufficient_scope", scope="read \"write\""`,
        },
      });

    const { repository, seed, fetchOf, lost } = setup(challenge);
    const row = await seed();

    await fetchOf(GRANT_RESOURCE, post(INITIALIZE));

    const stored = repository.rows.get(row.id)!;
    expect(
      openMcpGrant(grantRing, stored, stored).challengeScope,
    ).toBeUndefined();
    expect(lost).toHaveBeenCalledTimes(1);
  });

  it('does not treat another 403 as lost access', async () => {
    const forbidden = () =>
      new UndiciResponse('no', {
        status: 403,
        headers: { 'www-authenticate': 'Bearer error="access_denied"' },
      });

    const { seed, fetchOf, lost, refreshes } = setup(forbidden);
    await seed();

    const response = await fetchOf(GRANT_RESOURCE, post(INITIALIZE));

    expect(response.status).toBe(403);
    expect(lost).not.toHaveBeenCalled();
    expect(refreshes).toStrictEqual([]);
  });

  it('fails a request with no grant, reports lost access, and sends nothing', async () => {
    const { fetchOf, lost, send } = setup(ok);

    await expect(
      fetchOf(GRANT_RESOURCE, post(INITIALIZE)),
    ).rejects.toBeInstanceOf(McpGrantUnavailableError);
    expect(lost).toHaveBeenCalledTimes(1);
    expect(send).not.toHaveBeenCalled();
  });

  it('fails a request when a refresh cannot run, without lost access', async () => {
    const { repository, seed, fetchOf, lost } = setup(unauthorized);
    await seed();
    repository.takeRefreshLease = () => Promise.resolve(undefined);

    await expect(
      fetchOf(GRANT_RESOURCE, post(INITIALIZE)),
    ).rejects.toBeInstanceOf(McpGrantUnavailableError);
    expect(lost).not.toHaveBeenCalled();
  });

  it('passes a store failure on unchanged', async () => {
    const { repository, seed, fetchOf, lost } = setup(ok);
    await seed();
    repository.findInstallationGrant = () =>
      Promise.reject(new Error('database unavailable'));

    await expect(fetchOf(GRANT_RESOURCE, post(INITIALIZE))).rejects.toThrow(
      'database unavailable',
    );
    expect(lost).not.toHaveBeenCalled();
  });

  it('streams the answer and passes a cancel on to the socket', async () => {
    const cancelled = vi.fn();
    const encoder = new TextEncoder();

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('data: one\n\n'));
      },
      cancel: cancelled,
    });

    const { seed, fetchOf } = setup(
      () =>
        new UndiciResponse(stream, {
          status: 200,
          headers: { 'content-type': 'text/event-stream' },
        }),
    );

    await seed();

    const response = await fetchOf(GRANT_RESOURCE, { method: 'GET' });
    const reader = response.body!.getReader();
    const first = await reader.read();

    expect(new TextDecoder().decode(first.value)).toBe('data: one\n\n');
    expect(response.headers.get('content-type')).toBe('text/event-stream');

    await reader.cancel('done');

    expect(cancelled).toHaveBeenCalledWith('done');
  });

  it('gives a no-body answer no body', async () => {
    const { seed, fetchOf } = setup(
      () => new UndiciResponse(null, { status: 204 }),
    );

    await seed();

    const response = await fetchOf(GRANT_RESOURCE, { method: 'DELETE' });

    expect(response.status).toBe(204);
    expect(response.body).toBeNull();
  });

  it('never sends a JSON-RPC batch again after a 401', async () => {
    const { seed, fetchOf, sent, refreshes } = setup(unauthorized);
    await seed();

    const response = await fetchOf(
      GRANT_RESOURCE,
      post(JSON.stringify([{ jsonrpc: '2.0', id: 1, method: 'tools/call' }])),
    );

    expect(response.status).toBe(401);
    expect(sent).toHaveLength(1);
    expect(refreshes).toStrictEqual([]);
  });

  it('treats a body that is not JSON-RPC as a request that is not a tool call', async () => {
    const { seed, fetchOf, sent } = setup((request) =>
      request.auth === `Bearer ${NEW}` ? ok() : unauthorized(),
    );

    await seed();

    await fetchOf(GRANT_RESOURCE, post('not json'));
    await fetchOf(GRANT_RESOURCE, post('[1]'));

    expect(sent).toHaveLength(3);
  });

  it('A request with no body and no method is a GET, and a 401 gets its one recovery', async () => {
    const { seed, fetchOf, send, sent, refreshes } = setup((request) =>
      request.auth === `Bearer ${NEW}` ? ok() : unauthorized(),
    );

    await seed();

    const response = await fetchOf(GRANT_RESOURCE);

    expect(response.status).toBe(200);
    expect(sent.map((request) => request.auth)).toStrictEqual([
      `Bearer ${OLD}`,
      `Bearer ${NEW}`,
    ]);
    expect(refreshes).toHaveLength(1);
    expect(send.mock.calls.map(([, init]) => init?.method)).toStrictEqual([
      'GET',
      'GET',
    ]);
  });

  it('streams the whole answer and ends the stream when the answer ends', async () => {
    const { seed, fetchOf } = setup(
      () => new UndiciResponse('{"a":1}', { status: 200 }),
    );

    await seed();

    const response = await fetchOf(GRANT_RESOURCE, post(INITIALIZE));

    await expect(response.text()).resolves.toBe('{"a":1}');
  });

  it('reads a scope challenge from a 403 only', async () => {
    const challenged = (status: number) =>
      new UndiciResponse('no', {
        status,
        headers: {
          'www-authenticate':
            'Bearer error="insufficient_scope", scope="write"',
        },
      });

    const { repository, seed, fetchOf, lost, sent } = setup((request) =>
      request.auth === `Bearer ${NEW}` ? ok() : challenged(401),
    );

    const row = await seed();

    const response = await fetchOf(GRANT_RESOURCE, post(INITIALIZE));

    expect(response.status).toBe(200);
    expect(sent).toHaveLength(2);
    expect(lost).not.toHaveBeenCalled();

    const stored = repository.rows.get(row.id)!;
    expect(
      openMcpGrant(grantRing, stored, stored).challengeScope,
    ).toBeUndefined();
  });

  it('The error of an unavailable grant has a fixed name and text', () => {
    const error = new McpGrantUnavailableError();

    expect(error.name).toBe('McpGrantUnavailableError');
    expect(error.message).toBe(
      'The MCP OAuth grant is not available for this request.',
    );
  });
});
