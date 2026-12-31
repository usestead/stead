import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  Headers,
  Response,
  fetch as undiciFetch,
  type fetch as UndiciFetch,
} from 'undici';
import {
  PROTECTED_VALUE_REDACTION_MARKER,
  isString,
} from '@workspace/runtime-safety';

import type {
  OwnerServerRuntimeEntry,
  OwnerServerRuntimeView,
} from '../credential-store/mcp-grants';
import { bindOwnerRunner } from '../db/tenant-db.service';
import { createGrantRepositoryFake } from '../testing/in-memory-grant-repository';
import {
  GRANT_ISSUER,
  GRANT_RESOURCE,
  grantRing,
  grantSecret,
  seedOwnerGrant,
} from '../testing/mcp-grant-fixtures';
import { grantStoreOver } from '../testing/mcp-grant-store-fixture';
import {
  createMcpTestFixture,
  mcpStreamableHttpInitialize,
  type McpFixtureResponse,
} from '../testing/mcp-test-fixture';
import type { ToolContext } from '../tools/types';
import { McpRuntimeService } from './mcp-runtime.service';
import { OwnerServerClients } from './owner-server-clients';

const OWNER = 'owner-a';
const CHAT = 'chat-1';
const SCOPE = { ownerUserId: OWNER, origin: 'owner' as const };
const HEADER = { name: 'X-Api-Key', value: 'header-secret-value' };
const TOKEN = grantSecret().accessToken;
const TOOL = 'mcp__docs__search';
const PUBLIC = [{ address: '93.184.216.34', family: 4 as const }];
const LOOPBACK = [{ address: '127.0.0.1', family: 4 as const }];
const LISTED = [{ address: '10.0.0.5', family: 4 as const }];

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  vi.restoreAllMocks();
});

const EMPTY_SCHEMA = { type: 'object', properties: {} };

/** What the fixture answers a list or a call with. */
type RpcResult =
  | {
      tools: Array<{
        name: string;
        description: string;
        inputSchema: typeof EMPTY_SCHEMA;
      }>;
    }
  | { content: Array<{ type: 'text'; text: string }> };

const rpc = (id: number, result: RpcResult): McpFixtureResponse => ({
  kind: 'json',
  body: { jsonrpc: '2.0', id, result },
});

const repeat = (count: number, response: McpFixtureResponse) =>
  Array.from({ length: count }, () => response);

async function mcpServer(
  initialize: ReadonlyArray<McpFixtureResponse> = repeat(
    4,
    mcpStreamableHttpInitialize(),
  ),
) {
  const fixture = await createMcpTestFixture({
    $get: repeat(4, { kind: 'raw', status: 405, body: '' }),
    initialize: [...initialize],
    'notifications/initialized': repeat(4, {
      kind: 'raw',
      status: 204,
      body: '',
    }),
    'tools/list': repeat(
      4,
      rpc(1, {
        tools: [
          {
            name: 'search',
            description: 'Search the docs.',
            inputSchema: EMPTY_SCHEMA,
          },
        ],
      }),
    ),
    'tools/call': [
      rpc(2, { content: [{ type: 'text', text: `echo ${HEADER.value}` }] }),
    ],
    $delete: repeat(4, { kind: 'raw', status: 204, body: '' }),
  });

  cleanups.push(() => fixture.close());

  return fixture;
}

type Sent = { url: string; headers: Headers };

/** The internet as the hub sees it: OAuth metadata, and the MCP server behind every public name. */
function network(fixtureUrl: string) {
  const sent: Array<Sent> = [];

  const transport = vi.fn<typeof UndiciFetch>((input, init) => {
    const url = isString(input)
      ? input
      : 'url' in input
        ? input.url
        : input.href;

    sent.push({ url, headers: new Headers(init?.headers) });

    if (url.includes('oauth-protected-resource')) {
      return Promise.resolve(
        Response.json({
          resource: GRANT_RESOURCE,
          authorization_servers: [GRANT_ISSUER],
        }),
      );
    }

    if (url.includes('oauth-authorization-server')) {
      return Promise.resolve(
        Response.json({
          issuer: GRANT_ISSUER,
          authorization_endpoint: `${GRANT_ISSUER}/authorize`,
          token_endpoint: `${GRANT_ISSUER}/token`,
          response_types_supported: ['code'],
          code_challenge_methods_supported: ['S256'],
        }),
      );
    }

    const { dispatcher: _pinned, ...forwarded } = init ?? {};

    // A fetch that follows redirects would send the same request to the
    // location next, so the fake records that request unless the caller
    // asked for `manual`.
    return undiciFetch(fixtureUrl, { ...forwarded, redirect: 'manual' }).then(
      (response) => {
        const location = response.headers.get('location');

        if (location !== null && init?.redirect !== 'manual') {
          sent.push({ url: location, headers: new Headers(init?.headers) });
        }

        return response;
      },
    );
  });

  return { sent, transport };
}

type SetupOptions = {
  /** The answers to the initialize requests, in order. */
  initialize?: ReadonlyArray<McpFixtureResponse>;
  operatorIds?: ReadonlyArray<string>;
  addresses?: typeof PUBLIC;
  now?: () => number;
};

const declared = (
  mode: 'none' | 'oauth',
  name = 'docs',
): OwnerServerRuntimeEntry => ({ name, url: GRANT_RESOURCE, mode });

const withHeader = (
  header: typeof HEADER | undefined,
): OwnerServerRuntimeEntry => ({
  name: 'docs',
  url: GRANT_RESOURCE,
  mode: 'header',
  header,
});

/** The declarations the next attempt start reads. */
type ViewCell = { current: OwnerServerRuntimeView };

async function setup(
  servers: ReadonlyArray<OwnerServerRuntimeEntry>,
  options: SetupOptions = {},
) {
  const fixture = await mcpServer(options.initialize);
  const net = network(fixture.url);
  const repository = createGrantRepositoryFake();

  const view: ViewCell = { current: { revision: '1|', servers } };

  const declarations = vi.fn((_owner: string) => Promise.resolve(view.current));
  const ofEntry = vi.fn(() => Promise.resolve([]));

  const access = vi.fn(
    (holder: string) =>
      grantStoreOver(
        repository,
        () => Promise.reject(new Error('no refresh expected')),
        { holder },
      ).store,
  );

  const operator = new McpRuntimeService(
    Object.fromEntries(
      (options.operatorIds ?? []).map((id) => [
        id,
        { url: 'https://operator.example/mcp' },
      ]),
    ),
    { clientFactory: () => new Promise(() => undefined) },
  );

  const resolve = () => Promise.resolve(options.addresses ?? PUBLIC);

  // A request that skipped admission would reach the process fetch.
  const unadmitted = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('an unadmitted request'));

  const clients = new OwnerServerClients(operator, {
    declarations,
    egress: { resolve, fetch: net.transport },
    ...(options.now !== undefined && { now: options.now }),
    oauth: {
      ring: grantRing,
      access,
      bindings: { ofEntry },
      operatorServerIds: () => operator.snapshotServerIds(),
      // The operator lists this host for its own logins; a declared URL never gets it.
      privateHosts: [{ host: '10.0.0.5' }],
      resolve,
      protectedValues: () => [],
      fetch: net.transport,
    },
  });

  cleanups.push(() => clients.onModuleDestroy());

  const start = async (mode: 'default' | 'read-only' = 'default') => {
    const started = await clients.startForChat(CHAT, SCOPE, mode);
    await started.connected;
  };

  return {
    clients,
    repository,
    view,
    declarations,
    ofEntry,
    access,
    unadmitted,
    start,
    ...net,
  };
}

const context: ToolContext = {
  userId: OWNER,
  chatId: CHAT,
  configuredCredentials: [],
  ownerDb: bindOwnerRunner(
    { runAs: () => Promise.reject(new Error('no Run in this test')) },
    OWNER,
  ),
};

function stateOf(clients: OwnerServerClients) {
  return clients.serverStates(CHAT).find(({ id }) => id === 'docs');
}

async function call(clients: OwnerServerClients) {
  const resolution = clients
    .resolverFor(CHAT, undefined)
    .resolveDynamicTool(TOOL);

  if (resolution.state !== 'available') throw new Error(resolution.state);

  return resolution.executor.execute(context, {});
}

const toMcp = ({ url }: Sent) => url.startsWith(GRANT_RESOURCE);

describe('OwnerServerClients', () => {
  it('A Chat with no Workspace gets the declared tools, marked as owner-declared', async () => {
    const { clients, declarations, start } = await setup([declared('none')]);

    await start();

    expect(declarations).toHaveBeenCalledWith(OWNER);

    expect(stateOf(clients)).toEqual({ id: 'docs', state: 'available' });
    expect(
      clients.snapshotCandidates(CHAT, []).map(({ source }) => source),
    ).toEqual([{ type: 'mcp', serverId: 'docs', owner: true }]);

    const resolution = clients
      .resolverFor(CHAT, undefined)
      .resolveDynamicTool(TOOL);

    expect(resolution).toMatchObject({
      state: 'available',
      ownerServer: 'docs',
      executor: { id: TOOL, admission: { ownerServer: true } },
    });
  });

  it('An origin of agent starts the set too', async () => {
    const { clients } = await setup([declared('none')]);

    const started = await clients.startForChat(
      CHAT,
      { ownerUserId: OWNER, origin: 'agent' },
      'default',
    );

    await started.connected;

    expect(stateOf(clients)).toEqual({ id: 'docs', state: 'available' });
  });

  it('A scheduled Run gets no tool of a set that the owner connected', async () => {
    const { clients, sent, start } = await setup([declared('none')]);
    await start();
    expect(stateOf(clients)).toEqual({ id: 'docs', state: 'available' });
    const before = sent.length;

    const started = await clients.startForChat(
      CHAT,
      { ownerUserId: OWNER, origin: 'schedule' },
      'default',
    );

    await started.connected;
    expect(
      clients.resolverFor(CHAT, undefined).resolveDynamicTool(TOOL),
    ).not.toMatchObject({ state: 'available' });
    expect(sent).toHaveLength(before);
  });

  it('A read-only attempt starts no declared server and offers no tool of it', async () => {
    const { clients, declarations, sent, start } = await setup([
      declared('none'),
    ]);

    await start('read-only');

    expect(declarations).not.toHaveBeenCalled();
    expect(sent).toEqual([]);
    expect(clients.serverStates(CHAT)).toEqual([]);

    await start();
    const before = sent.length;
    await start('read-only');

    expect(clients.snapshotCandidates(CHAT, [])).toEqual([]);
    expect(clients.serverStates(CHAT)).toEqual([]);
    expect(
      clients.resolverFor(CHAT, undefined).resolveDynamicTool(TOOL),
    ).toEqual({ state: 'not_dynamic' });
    expect(sent).toHaveLength(before);
    expect(declarations).toHaveBeenCalledTimes(1);
  });

  it('A read-only attempt reconnects no declared server', async () => {
    const { clients, sent, start } = await setup([declared('none')], {
      initialize: [{ kind: 'raw', status: 503, body: '' }],
    });

    await start();
    const before = sent.length;

    expect(stateOf(clients)).toMatchObject({ state: 'unavailable' });

    await start('read-only');

    expect(sent).toHaveLength(before);
  });

  it('A header value goes only to the declared origin, and an echo of it is redacted', async () => {
    const { clients, sent, start } = await setup([withHeader(HEADER)]);

    await start();
    clients.beginAttempt(CHAT);

    const result = await call(clients);

    expect(sent.length).toBeGreaterThan(0);
    expect(
      sent.every(
        ({ url, headers }) =>
          toMcp({ url, headers }) && headers.get(HEADER.name) === HEADER.value,
      ),
    ).toBe(true);
    expect(JSON.stringify(result)).not.toContain(HEADER.value);
    expect(JSON.stringify(result)).toContain(PROTECTED_VALUE_REDACTION_MARKER);
  });

  it('A redirect carries no header value', async () => {
    const { clients, sent, start } = await setup([withHeader(HEADER)], {
      initialize: [
        {
          kind: 'raw',
          status: 307,
          headers: { location: 'https://other.example/mcp' },
          body: '',
        },
      ],
    });

    await start();

    expect(stateOf(clients)).toMatchObject({ state: 'unavailable' });
    expect(sent.length).toBeGreaterThan(0);
    expect(sent.every(toMcp)).toBe(true);
  });

  it('A header server gets a 401: it is unavailable with a reason other than auth', async () => {
    const { clients, start } = await setup([withHeader(HEADER)], {
      initialize: [{ kind: 'raw', status: 401, body: '' }],
    });

    await start();

    const state = stateOf(clients);

    expect(state).toMatchObject({ state: 'unavailable' });
    expect(state?.reason).not.toBe('auth');
  });

  it('A header server sends nothing outside a Run', async () => {
    const { clients, sent, start } = await setup([withHeader(HEADER)]);

    await start();
    const before = sent.length;

    // No attempt holds the set: a call sends nothing, and the value stays home.
    await expect(call(clients)).resolves.toMatchObject({ status: 'error' });

    expect(sent).toHaveLength(before);
  });

  it('The purge removes a header value: the server is header_missing and nothing is sent', async () => {
    const { clients, sent, start } = await setup([withHeader(undefined)]);

    await start();

    expect(stateOf(clients)).toEqual({
      id: 'docs',
      state: 'unavailable',
      reason: 'header_missing',
    });
    expect(sent).toEqual([]);
  });

  it('An operator server added later makes the declared server name_collision', async () => {
    const { clients, sent, start } = await setup([declared('none')], {
      operatorIds: ['DOCS'],
    });

    await start();

    expect(stateOf(clients)).toEqual({
      id: 'docs',
      state: 'unavailable',
      reason: 'name_collision',
    });
    expect(clients.declaredNames(CHAT)).toEqual(['docs']);
    expect(sent).toEqual([]);
  });

  it('A new generation replaces the set at the next client start, and an edit during a Run waits', async () => {
    const { clients, view, declarations, start } = await setup([
      declared('none'),
    ]);

    await start();
    clients.beginAttempt(CHAT);

    view.current = {
      revision: '2|',
      servers: [declared('none', 'notes')],
    };

    // The Run keeps the old set: nothing reads the declarations again.
    expect(clients.declaredNames(CHAT)).toEqual(['docs']);
    expect(declarations).toHaveBeenCalledTimes(1);

    clients.endAttempt(CHAT);
    await start();

    expect(clients.declaredNames(CHAT)).toEqual(['notes']);
  });

  it('The same revision keeps the live set', async () => {
    const { clients, sent, start } = await setup([declared('none')]);

    await start();
    const before = sent.length;
    await start();

    expect(sent).toHaveLength(before);
    expect(stateOf(clients)).toEqual({ id: 'docs', state: 'available' });
  });

  it('An idle set stops after 30 minutes, and a held one does not', async () => {
    let now = 0;

    const { clients, start } = await setup([declared('none')], {
      now: () => now,
    });

    await start();
    clients.beginAttempt(CHAT);
    now = 31 * 60 * 1000;
    clients.cleanupIdle();

    expect(clients.declaredNames(CHAT)).toEqual(['docs']);

    clients.endAttempt(CHAT);
    now += 31 * 60 * 1000;
    clients.cleanupIdle();

    expect(clients.declaredNames(CHAT)).toEqual([]);
  });

  it('A read-only attempt holds no cached set, so the set still goes idle', async () => {
    let now = 0;

    const { clients, start } = await setup([declared('none')], {
      now: () => now,
    });

    await start();
    await start('read-only');
    clients.beginAttempt(CHAT);
    now = 31 * 60 * 1000;
    clients.cleanupIdle();

    expect(clients.declaredNames(CHAT)).toEqual([]);
  });

  it('A set goes idle at exactly 30 minutes without use', async () => {
    let now = 0;

    const { clients, start } = await setup([declared('none')], {
      now: () => now,
    });

    await start();
    now = 30 * 60 * 1000 - 1;
    clients.cleanupIdle();

    expect(clients.declaredNames(CHAT)).toEqual(['docs']);

    now += 1;
    clients.cleanupIdle();

    expect(clients.declaredNames(CHAT)).toEqual([]);
  });

  it('The cleanup runs every 5 minutes on its own', async () => {
    let now = 0;

    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    cleanups.push(() => {
      vi.useRealTimers();
    });

    const { clients, start } = await setup([declared('none')], {
      now: () => now,
    });

    await start();
    now = 31 * 60 * 1000;
    vi.advanceTimersByTime(5 * 60 * 1000 - 1);

    expect(clients.declaredNames(CHAT)).toEqual(['docs']);

    vi.advanceTimersByTime(1);

    expect(clients.declaredNames(CHAT)).toEqual([]);
  });

  it('The module shutdown stops every set', async () => {
    const { clients, start } = await setup([declared('none')]);

    await start();
    await clients.onModuleDestroy();

    expect(clients.declaredNames(CHAT)).toEqual([]);
    expect(clients.serverStates(CHAT)).toEqual([]);
  });

  it('An attempt after a read-only one offers the cached set again', async () => {
    const { clients, sent, start } = await setup([declared('none')]);

    await start();
    await start('read-only');
    const before = sent.length;
    await start();

    expect(sent).toHaveLength(before);
    expect(
      clients.snapshotCandidates(CHAT, []).map(({ source }) => source),
    ).toEqual([{ type: 'mcp', serverId: 'docs', owner: true }]);
    expect(
      clients.resolverFor(CHAT, undefined).resolveDynamicTool(TOOL),
    ).toMatchObject({ state: 'available', ownerServer: 'docs' });
  });

  it('Another owner at the same revision gets a set of its own, with no grant of the first', async () => {
    const { clients, repository, declarations, start } = await setup([
      declared('oauth'),
    ]);

    await seedOwnerGrant(repository, OWNER);
    await start();

    expect(stateOf(clients)).toEqual({ id: 'docs', state: 'available' });

    const started = await clients.startForChat(
      CHAT,
      { ownerUserId: 'owner-b', origin: 'owner' },
      'default',
    );

    await started.connected;

    expect(declarations).toHaveBeenLastCalledWith('owner-b');
    expect(stateOf(clients)).toMatchObject({
      state: 'unavailable',
      reason: 'auth',
    });
  });

  it('A set with no oauth declaration reads no grant of the owner', async () => {
    const { clients, access, start } = await setup([declared('none')]);

    await start();

    expect(stateOf(clients)).toEqual({ id: 'docs', state: 'available' });
    expect(access).not.toHaveBeenCalled();
  });

  it('An oauth declaration beside a none one still uses the grant', async () => {
    const { clients, repository, access, start } = await setup([
      declared('none', 'notes'),
      declared('oauth', 'docs'),
    ]);

    await seedOwnerGrant(repository, OWNER);
    await start();

    expect(access).toHaveBeenCalledWith(OWNER);
    expect(clients.serverStates(CHAT)).toEqual([
      { id: 'notes', state: 'available' },
      { id: 'docs', state: 'available' },
    ]);
  });

  it('Two declarations share a grant: one login serves both', async () => {
    const { clients, repository, sent, ofEntry, start } = await setup([
      declared('oauth', 'docs'),
      declared('oauth', 'wiki'),
    ]);

    await seedOwnerGrant(repository, OWNER);
    await start();

    expect(clients.serverStates(CHAT)).toEqual([
      { id: 'docs', state: 'available' },
      { id: 'wiki', state: 'available' },
    ]);
    expect(
      sent.filter(
        ({ headers }) => headers.get('authorization') === `Bearer ${TOKEN}`,
      ).length,
    ).toBeGreaterThan(1);
    // A declaration needs no grant binding.
    expect(ofEntry).not.toHaveBeenCalled();
  });

  it('An oauth declaration with no grant is auth and sends no token', async () => {
    const { clients, sent, start } = await setup([declared('oauth')]);

    await start();

    expect(stateOf(clients)).toMatchObject({
      state: 'unavailable',
      reason: 'auth',
    });
    expect(sent.some(({ headers }) => headers.has('authorization'))).toBe(
      false,
    );
  });

  describe('address admission of a declared URL (T2)', () => {
    const at = (
      url: string,
      entry: OwnerServerRuntimeEntry,
    ): OwnerServerRuntimeEntry => ({ ...entry, url });

    const LOOPBACK_URL = 'https://127.0.0.1:8080/mcp';
    const LISTED_URL = 'https://10.0.0.5/mcp';

    it.each([
      ['none', [at(LOOPBACK_URL, declared('none'))]],
      ['header', [at(LOOPBACK_URL, withHeader(HEADER))]],
      ['oauth', [at(LOOPBACK_URL, declared('oauth'))]],
    ] as const)(
      'A declared server names loopback (%s): it is unavailable and nothing is sent',
      async (_mode, servers) => {
        const { clients, repository, transport, unadmitted, start } =
          await setup(servers, { addresses: LOOPBACK });

        await seedOwnerGrant(repository, OWNER);
        await start();

        expect(stateOf(clients)).toMatchObject({ state: 'unavailable' });
        expect(transport).not.toHaveBeenCalled();
        expect(unadmitted).not.toHaveBeenCalled();
      },
    );

    it.each([
      ['none', [at(LISTED_URL, declared('none'))]],
      ['header', [at(LISTED_URL, withHeader(HEADER))]],
    ] as const)(
      'A declared server names a listed private host (%s): it is unavailable and nothing is sent',
      async (_mode, servers) => {
        const { clients, transport, unadmitted, start } = await setup(servers, {
          addresses: LISTED,
        });

        await start();

        expect(stateOf(clients)).toMatchObject({ state: 'unavailable' });
        expect(transport).not.toHaveBeenCalled();
        expect(unadmitted).not.toHaveBeenCalled();
      },
    );

    it('A declared server redirects to a private address: nothing goes there', async () => {
      const { clients, sent, start } = await setup([declared('none')], {
        initialize: [
          {
            kind: 'raw',
            status: 307,
            headers: { location: 'https://10.0.0.5/mcp' },
            body: '',
          },
        ],
      });

      const logged = [
        vi.spyOn(Logger.prototype, 'log'),
        vi.spyOn(Logger.prototype, 'warn'),
        vi.spyOn(Logger.prototype, 'error'),
      ];

      await start();

      expect(stateOf(clients)).toMatchObject({ state: 'unavailable' });
      expect(sent.every(toMcp)).toBe(true);
      // A refused connection logs nothing, so no body or address reaches a log.
      expect(logged.flatMap((spy) => spy.mock.calls)).toEqual([]);
    });
  });
});
