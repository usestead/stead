import { Agent, Headers, Response, type fetch as undiciFetch } from 'undici';
import { isString } from '@workspace/runtime-safety';
import { describe, expect, it, vi } from 'vitest';

import { createGrantRepositoryFake } from '../../testing/in-memory-grant-repository';
import {
  GRANT_ISSUER,
  GRANT_RESOURCE,
  grantSecret,
  seedGrant,
} from '../../testing/mcp-grant-fixtures';
import { grantStoreOver } from '../../testing/mcp-grant-store-fixture';
import { McpOAuthError } from './oauth-failure';
import type { McpEgressSource, McpFetchFunction } from '../egress/mcp-fetch';
import { createOperatorConnector } from './operator-connector';

const SERVER = { serverId: 'docs', url: GRANT_RESOURCE, oauth: {} };
const PUBLIC = [{ address: '93.184.216.34', family: 4 as const }];

type Transport = typeof undiciFetch;

function json(
  body: Readonly<Record<string, string | number | ReadonlyArray<string>>>,
) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

/** An authorization server and a resource server that publish their metadata. */
function network(
  metadataStatus = 200,
  issuer = GRANT_ISSUER,
  answer: () => Response = () => new Response('{}', { status: 200 }),
) {
  const requests: Array<{ url: string; auth: string | null }> = [];
  const dispatchers: Array<unknown> = [];
  const resourceDispatchers: Array<unknown> = [];

  const transport = vi.fn<Transport>((input, init) => {
    const url = isString(input)
      ? input
      : 'url' in input
        ? input.url
        : input.href;

    dispatchers.push(init?.dispatcher);

    if (url === GRANT_RESOURCE) resourceDispatchers.push(init?.dispatcher);
    requests.push({
      url,
      auth: new Headers(init?.headers).get('authorization'),
    });

    if (url.includes('oauth-protected-resource')) {
      return Promise.resolve(
        metadataStatus === 200
          ? json({
              resource: GRANT_RESOURCE,
              authorization_servers: [issuer],
            })
          : new Response('missing', { status: metadataStatus }),
      );
    }

    if (
      url.includes('oauth-authorization-server') ||
      url.includes('openid-configuration')
    ) {
      return Promise.resolve(
        json({
          issuer,
          authorization_endpoint: `${issuer}/authorize`,
          token_endpoint: `${issuer}/token`,
          response_types_supported: ['code'],
          code_challenge_methods_supported: ['S256'],
        }),
      );
    }

    return Promise.resolve(answer());
  });

  return { requests, dispatchers, resourceDispatchers, transport };
}

type SetupOptions = {
  answer?: () => Response;
  authAddress?: typeof PUBLIC;
};

function setup(
  metadataStatus = 200,
  serverAddress = PUBLIC,
  issuer = GRANT_ISSUER,
  { answer, authAddress = PUBLIC }: SetupOptions = {},
) {
  const repository = createGrantRepositoryFake();

  // A refresh is not exercised here: it would fail loudly if it ran.
  const { store, fetches } = grantStoreOver(repository, () =>
    Promise.reject(new Error('no refresh expected')),
  );

  const net = network(metadataStatus, issuer, answer);
  const sources: Array<McpEgressSource> = [];

  const connector = createOperatorConnector({
    access: (source) => {
      sources.push(source);

      return store;
    },
    fetches,
    privateHosts: [],
    protectedValues: () => [],
    resolve: (host) =>
      Promise.resolve(
        host === 'mcp.example'
          ? serverAddress
          : host === 'auth.example'
            ? authAddress
            : PUBLIC,
      ),
    fetch: net.transport,
  });

  return { repository, connector, access: store, fetches, sources, ...net };
}

describe('createOperatorConnector', () => {
  it('reports auth with the grants it saw when the server has no grant', async () => {
    const { connector, requests } = setup();

    await expect(connector.open(SERVER)).resolves.toStrictEqual({
      kind: 'auth',
      resource: GRANT_RESOURCE,
      fingerprint: '',
    });
    expect(requests.some((request) => request.url === GRANT_RESOURCE)).toBe(
      false,
    );
  });

  it('reports auth for a grant that needs a login', async () => {
    const { repository, connector } = setup();
    const row = await seedGrant(repository);
    await repository.markNeedsLogin({
      id: row.id,
      expectedVersion: row.version,
    });

    await expect(connector.open(SERVER)).resolves.toMatchObject({
      kind: 'auth',
      fingerprint: `${row.id}:1`,
    });
  });

  it('opens a connection whose fetch carries the stored token to the server', async () => {
    const { repository, connector, requests } = setup();
    const row = await seedGrant(repository);

    const opening = await connector.open(SERVER);

    expect(opening).toMatchObject({
      kind: 'connection',
      resource: GRANT_RESOURCE,
      fingerprint: `${row.id}:1`,
    });

    if (opening.kind !== 'connection') throw new Error('expected a connection');

    await opening.fetch(GRANT_RESOURCE, {
      method: 'POST',
      body: '{"method":"initialize"}',
    });

    const sent = requests.filter((request) => request.url === GRANT_RESOURCE);
    expect(sent).toStrictEqual([
      { url: GRANT_RESOURCE, auth: `Bearer ${grantSecret().accessToken}` },
    ]);
    expect(opening.lostAccess()).toBe(false);

    opening.dispose();
  });

  it('sends no token with a discovery request', async () => {
    const { repository, connector, requests } = setup();
    await seedGrant(repository);

    await connector.open(SERVER);

    expect(requests.filter((request) => request.auth !== null)).toStrictEqual(
      [],
    );
  });

  it('fails when discovery fails', async () => {
    const { connector } = setup(404);

    await expect(connector.open(SERVER)).rejects.toStrictEqual(
      new McpOAuthError('discovery_failed'),
    );
  });

  it('refuses a metadata address even for an operator server', async () => {
    const { connector, requests } = setup(200, [
      { address: '169.254.169.254', family: 4 },
    ]);

    await expect(connector.open(SERVER)).rejects.toStrictEqual(
      new McpOAuthError('address_refused'),
    );
    expect(requests).toStrictEqual([]);
  });

  it('A login during the opening read is a change: the auth record is the read that judged the grant', async () => {
    const { repository, connector, requests } = setup();
    const row = await seedGrant(repository);

    await repository.markNeedsLogin({ id: row.id, expectedVersion: 1 });

    // A login lands right after the opening reads the grants of the resource.
    vi.spyOn(repository, 'listInstallationGrants').mockImplementationOnce(
      async () => {
        const rows = [...repository.rows.values()];
        const now = repository.rows.get(row.id);

        await repository.replaceGrant({
          id: row.id,
          expectedVersion: now?.version ?? 0,
          keyId: row.keyId,
          payloadFormat: row.payloadFormat,
          payload: row.payload,
          expiresAt: null,
        });

        return rows;
      },
    );

    const opening = await connector.open(SERVER);

    // The read that judged the grant unusable is the one the record holds,
    // so the login that landed after it counts as a change.
    expect(opening).toMatchObject({ kind: 'auth', fingerprint: `${row.id}:1` });
    await expect(connector.fingerprint(GRANT_RESOURCE, SERVER)).resolves.toBe(
      `${row.id}:2`,
    );
    expect(requests.some((request) => request.url === GRANT_RESOURCE)).toBe(
      false,
    );
  });

  it('A changed issuer sends nothing: discovery names another issuer than the grant', async () => {
    const { repository, connector, requests } = setup(
      200,
      PUBLIC,
      'https://other-issuer.example',
    );

    const row = await seedGrant(repository);

    const opening = await connector.open(SERVER);

    expect(opening).toMatchObject({ kind: 'auth', fingerprint: `${row.id}:1` });
    expect(requests.filter((request) => request.auth !== null)).toStrictEqual(
      [],
    );
    expect(requests.some((request) => request.url === GRANT_RESOURCE)).toBe(
      false,
    );
  });

  it('An operator server on a private network connects, and discovery leaves no socket open', async () => {
    const { repository, connector, dispatchers } = setup(200, [
      { address: '10.0.0.5', family: 4 },
    ]);

    await seedGrant(repository);

    const opening = await connector.open(SERVER);

    expect(opening.kind).toBe('connection');
    expect(dispatchers.length).toBeGreaterThan(0);
    expect(
      dispatchers.every((agent) => agent instanceof Agent && agent.destroyed),
    ).toBe(true);
  });

  it('closes the discovery sockets for a server in auth too', async () => {
    const { connector, dispatchers } = setup();

    await expect(connector.open(SERVER)).resolves.toMatchObject({
      kind: 'auth',
    });
    expect(
      dispatchers.every((agent) => agent instanceof Agent && agent.destroyed),
    ).toBe(true);
  });

  it('Owners share the operator grant: any caller of the connection sends the one installation token', async () => {
    const { repository, connector, requests } = setup();
    await seedGrant(repository);

    const opening = await connector.open(SERVER);

    if (opening.kind !== 'connection') throw new Error('expected a connection');

    // The connection has no owner: two Runs of two owners use the same fetch.
    await opening.fetch(GRANT_RESOURCE, {
      method: 'POST',
      body: '{"method":"tools/list"}',
    });
    await opening.fetch(GRANT_RESOURCE, {
      method: 'POST',
      body: '{"method":"tools/list"}',
    });

    expect(
      requests
        .filter((request) => request.url === GRANT_RESOURCE)
        .map((request) => request.auth),
    ).toStrictEqual([
      `Bearer ${grantSecret().accessToken}`,
      `Bearer ${grantSecret().accessToken}`,
    ]);
  });

  it('A refresh survives the close of the connection that started it', async () => {
    const gate = Promise.withResolvers<void>();
    const repository = createGrantRepositoryFake();

    const refreshSend: McpFetchFunction = async () => {
      await gate.promise;

      return json({
        access_token: 'access-token-NEWNEWNEWNEW',
        token_type: 'Bearer',
        expires_in: 3600,
      });
    };

    const { store, fetches } = grantStoreOver(repository, refreshSend);
    const net = network();

    const connector = createOperatorConnector({
      access: () => store,
      fetches,
      privateHosts: [],
      protectedValues: () => [],
      resolve: () => Promise.resolve(PUBLIC),
      fetch: net.transport,
    });

    const row = await seedGrant(
      repository,
      grantSecret(),
      new Date(repository.clock + 60_000),
    );

    const opening = await connector.open(SERVER);

    if (opening.kind !== 'connection') throw new Error('expected a connection');

    const request = opening.fetch(GRANT_RESOURCE, {
      method: 'POST',
      body: '{"method":"initialize"}',
    });

    await vi.waitFor(() =>
      expect(repository.rows.get(row.id)?.exchangeVersion).toBe(1),
    );
    opening.dispose();
    gate.resolve();
    await request.catch(() => undefined);

    expect(repository.rows.get(row.id)).toMatchObject({
      status: 'active',
      version: 2,
    });
  });

  it('reports lost access when the server challenges for more scope', async () => {
    const { repository, connector } = setup(200, PUBLIC, GRANT_ISSUER, {
      answer: () =>
        new Response('no', {
          status: 403,
          headers: {
            'www-authenticate':
              'Bearer error="insufficient_scope", scope="write"',
          },
        }),
    });

    const row = await seedGrant(repository);

    const opening = await connector.open(SERVER);

    if (opening.kind !== 'connection') throw new Error('expected a connection');

    expect(opening.lostAccess()).toBe(false);
    expect(opening.authFingerprint()).toBe(`${row.id}:1`);

    // A login under another issuer after the opening: the lost-access record
    // reads the resource again and keeps the grant the request used.
    const other = await seedGrant(
      repository,
      grantSecret({ issuer: 'https://other-issuer.example' }),
    );

    await opening.fetch(GRANT_RESOURCE, {
      method: 'POST',
      body: '{"method":"initialize"}',
    });

    expect(opening.lostAccess()).toBe(true);
    expect(opening.authFingerprint()).toBe(
      [`${row.id}:1`, `${other.id}:1`].toSorted().join(','),
    );
  });

  it('keeps the opening fingerprint when the store cannot be read at a loss', async () => {
    const { repository, connector } = setup(200, PUBLIC, GRANT_ISSUER, {
      answer: () =>
        new Response('no', {
          status: 403,
          headers: {
            'www-authenticate':
              'Bearer error="insufficient_scope", scope="write"',
          },
        }),
    });

    const row = await seedGrant(repository);
    const opening = await connector.open(SERVER);

    if (opening.kind !== 'connection') throw new Error('expected a connection');

    repository.listInstallationGrants = () =>
      Promise.reject(new Error('db down'));

    await opening.fetch(GRANT_RESOURCE, {
      method: 'POST',
      body: '{"method":"initialize"}',
    });

    expect(opening.lostAccess()).toBe(true);
    expect(opening.authFingerprint()).toBe(`${row.id}:1`);
  });

  it('closes the sockets of the connection at its disposal', async () => {
    const { repository, connector, resourceDispatchers } = setup();
    await seedGrant(repository);

    const opening = await connector.open(SERVER);

    if (opening.kind !== 'connection') throw new Error('expected a connection');

    await opening.fetch(GRANT_RESOURCE, {
      method: 'POST',
      body: '{"method":"initialize"}',
    });

    expect(resourceDispatchers).toHaveLength(1);
    expect(
      resourceDispatchers.every(
        (agent) => agent instanceof Agent && !agent.destroyed,
      ),
    ).toBe(true);

    opening.dispose();

    expect(
      resourceDispatchers.every(
        (agent) => agent instanceof Agent && agent.destroyed,
      ),
    ).toBe(true);
  });

  it("A named authorization server skips the resource metadata, keeps its private address, and binds the grant to that entry's admission", async () => {
    const { repository, connector, sources, requests } = setup(
      200,
      PUBLIC,
      GRANT_ISSUER,
      { authAddress: [{ address: '10.0.0.5', family: 4 }] },
    );

    await seedGrant(repository);

    const server = {
      ...SERVER,
      oauth: { authorizationServer: GRANT_ISSUER },
    };

    await expect(connector.open(server)).resolves.toMatchObject({
      kind: 'connection',
      resource: GRANT_RESOURCE,
    });
    expect(
      requests.some((request) =>
        request.url.includes('oauth-protected-resource'),
      ),
    ).toBe(false);
    expect(sources).toStrictEqual([
      {
        kind: 'operator',
        serverUrl: GRANT_RESOURCE,
        authorizationServer: GRANT_ISSUER,
      },
    ]);
  });

  it('binds the grant of a server with no named authorization server to its URL alone', async () => {
    const { repository, connector, sources } = setup();
    await seedGrant(repository);

    await connector.open(SERVER);

    expect(sources).toStrictEqual([
      { kind: 'operator', serverUrl: GRANT_RESOURCE },
    ]);
  });

  it('closes the refresh fetches at disposal', () => {
    const { connector } = setup();

    expect(() => connector.dispose()).not.toThrow();
  });

  it('reads the fingerprint of a resource with no entry exemption', async () => {
    const { repository, connector, sources } = setup();
    const row = await seedGrant(repository);

    await expect(connector.fingerprint(GRANT_RESOURCE, SERVER)).resolves.toBe(
      `${row.id}:1`,
    );
    expect(sources).toStrictEqual([{ kind: 'workspace' }]);
  });
});
