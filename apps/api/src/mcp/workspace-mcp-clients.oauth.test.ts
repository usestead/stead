import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  Headers,
  Response,
  fetch as undiciFetch,
  type fetch as UndiciFetch,
} from 'undici';
import { isString } from '@workspace/runtime-safety';
import { type McpServerEntry } from '@workspace/machine-protocol';

import { canonicalResourceKey } from '../credential-store/mcp-grants';
import type { McpGrantBindingRow } from '../db/schema';
import { MachineConnector } from '../machines/machine-connector.service';
import { createGrantRepositoryFake } from '../testing/in-memory-grant-repository';
import {
  GRANT_ISSUER,
  GRANT_RESOURCE,
  grantRing,
  grantSecret,
  seedOwnerGrant,
} from '../testing/mcp-grant-fixtures';
import { grantStoreOver } from '../testing/mcp-grant-store-fixture';
import { createProtocolPeer } from '../testing/machine-protocol-peer';
import {
  createMcpTestFixture,
  mcpStreamableHttpInitialize,
  type McpTestFixture,
} from '../testing/mcp-test-fixture';
import { McpServerClient } from './client/mcp-server-client';
import {
  McpRuntimeService,
  type McpRuntimeClient,
  type McpRuntimeClientFactory,
} from './mcp-runtime.service';
import { keyedDefinitionDigest } from './oauth/definition-digest';
import { workspaceEntryFacts } from './owner-logins/owner-binding';
import {
  usesOwnerCredentials,
  WorkspaceMcpClients,
  type WorkspaceMcpKey,
} from './workspace-mcp-clients';

const OWNER = 'owner-a';
const TOKEN = grantSecret().accessToken;
const ROOT = 'machine://devl/srv/work';
const KEY: WorkspaceMcpKey = { chatId: 'chat-1', root: ROOT, generation: 1 };
const SCOPE = { ownerUserId: OWNER, origin: 'owner' as const };
const PUBLIC = [{ address: '93.184.216.34', family: 4 as const }];

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  vi.restoreAllMocks();
});

function json(body: Readonly<Record<string, string | ReadonlyArray<string>>>) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

async function mcpServer(): Promise<McpTestFixture> {
  const fixture = await createMcpTestFixture({
    $get: [{ kind: 'raw', status: 405, body: '' }],
    initialize: [mcpStreamableHttpInitialize()],
    'notifications/initialized': [{ kind: 'raw', status: 204, body: '' }],
    'tools/list': [
      {
        kind: 'json',
        body: {
          jsonrpc: '2.0',
          id: 1,
          result: {
            tools: [
              {
                name: 'search',
                description: 'Search the docs.',
                inputSchema: { type: 'object', properties: {} },
              },
            ],
          },
        },
      },
    ],
    $delete: [{ kind: 'raw', status: 204, body: '' }],
  });

  cleanups.push(() => fixture.close());

  return fixture;
}

/** The internet as the hub sees it: the OAuth metadata, and the MCP server behind its public name. */
function network(fixture: McpTestFixture) {
  const sent: Array<{ url: string; auth: string | null }> = [];

  const transport = vi.fn<typeof UndiciFetch>((input, init) => {
    const url = isString(input)
      ? input
      : 'url' in input
        ? input.url
        : input.href;

    sent.push({ url, auth: new Headers(init?.headers).get('authorization') });

    if (url.includes('oauth-protected-resource')) {
      return Promise.resolve(
        json({
          resource: GRANT_RESOURCE,
          authorization_servers: [GRANT_ISSUER],
        }),
      );
    }

    if (url.includes('oauth-authorization-server')) {
      return Promise.resolve(
        json({
          issuer: GRANT_ISSUER,
          authorization_endpoint: `${GRANT_ISSUER}/authorize`,
          token_endpoint: `${GRANT_ISSUER}/token`,
          response_types_supported: ['code'],
          code_challenge_methods_supported: ['S256'],
        }),
      );
    }

    const { dispatcher: _pinned, ...forwarded } = init ?? {};

    return undiciFetch(fixture.url, forwarded);
  });

  return { sent, transport };
}

function binding(): McpGrantBindingRow {
  const digest = keyedDefinitionDigest(
    grantRing,
    workspaceEntryFacts('docs', { url: GRANT_RESOURCE }),
  );

  return {
    id: crypto.randomUUID(),
    ownerUserId: OWNER,
    machine: 'devl',
    rootPath: '/srv/work',
    serverName: 'docs',
    resource: canonicalResourceKey(GRANT_RESOURCE),
    issuer: GRANT_ISSUER,
    definitionDigest: digest.digest,
    digestKeyId: digest.keyId,
    createdAt: new Date(),
  };
}

function machine(servers: ReadonlyArray<McpServerEntry>) {
  const peer = createProtocolPeer({
    roots: ['/srv/work'],
    answers: { 'mcp.servers': { value: { servers: [...servers] } } },
  });

  const connector = new MachineConnector({
    machines: {
      ssh: { knownHostsFile: '/etc/stead/machine_known_hosts' },
      hosts: { devl: { destination: 'box' } },
    },
    hubVersion: '9.9.9',
    bindIdentity: () => Promise.resolve('match'),
    handshakeTimeoutMs: 2000,
    requestHandler: peer.factory.requestHandler,
    streamHandler: peer.factory.streamHandler,
    transportFactory: { open: (options) => peer.factory.open(options) },
  });

  cleanups.push(() => connector.onModuleDestroy());

  return { connector, peer };
}

const OAUTH_ENTRY: McpServerEntry = {
  name: 'docs',
  state: 'available',
  transport: 'http',
  oauth: { url: GRANT_RESOURCE },
};

const PLAIN_ENTRY: McpServerEntry = {
  name: 'plain',
  state: 'available',
  transport: 'http',
};

type SetupOptions = {
  servers?: ReadonlyArray<McpServerEntry>;
  operatorIds?: ReadonlyArray<string>;
  addresses?: typeof PUBLIC;
  now?: () => number;
  /** Answer each hub-opened connection with a client that serves no tools. */
  fakeHub?: boolean;
  /** As `fakeHub`, after one request through the connection's fetch a macrotask later, as the SDK's initialize does. */
  delayedHub?: boolean;
  /** The names the Chat's owner declared. */
  declaredNames?: ReadonlyArray<string>;
};

async function setup(options: SetupOptions = {}) {
  const fixture = await mcpServer();
  const net = network(fixture);
  const repository = createGrantRepositoryFake();
  const bindings: Array<McpGrantBindingRow> = [];
  const machineOpens: Array<string> = [];
  const hubConfigs: Array<Parameters<McpRuntimeClientFactory>[0]> = [];

  const { connector, peer } = machine(
    options.servers ?? [OAUTH_ENTRY, PLAIN_ENTRY],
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

  const clientFactory: McpRuntimeClientFactory = (config) => {
    if ('machine' in config) {
      machineOpens.push(config.server);

      const relayed: McpRuntimeClient = {
        discover: () => Promise.resolve({ tools: [], refused: [] }),
        close: () => Promise.resolve(),
      };

      return Promise.resolve(relayed);
    }

    if ('command' in config) {
      return Promise.reject(new Error('no stdio server in this Workspace'));
    }

    hubConfigs.push(config);

    if (options.delayedHub === true && 'fetch' in config) {
      const send = config.fetch;

      return new Promise((resolve) => setTimeout(resolve, 0))
        .then(() => send?.(GRANT_RESOURCE, { method: 'POST', body: '{}' }))
        .then(() => ({
          discover: () => Promise.resolve({ tools: [], refused: [] }),
          close: () => Promise.resolve(),
        }));
    }

    return options.fakeHub === true
      ? Promise.resolve({
          discover: () => Promise.resolve({ tools: [], refused: [] }),
          close: () => Promise.resolve(),
        })
      : McpServerClient.connect(config);
  };

  const clients = new WorkspaceMcpClients(operator, {
    connector,
    ...(options.now !== undefined && { now: options.now }),
    declaredNames: () => options.declaredNames ?? [],
    clientFactory,
    oauth: {
      ring: grantRing,
      access: (holder) =>
        grantStoreOver(
          repository,
          () => Promise.reject(new Error('no refresh expected')),
          { holder },
        ).store,
      bindings: {
        ofEntry: (owner, target, serverName) =>
          Promise.resolve(
            bindings.filter(
              (row) =>
                row.ownerUserId === owner &&
                row.machine === target.machine &&
                row.rootPath === target.rootPath &&
                row.serverName === serverName,
            ),
          ),
      },
      operatorServerIds: () => operator.snapshotServerIds(),
      privateHosts: [],
      resolve: () => Promise.resolve(options.addresses ?? PUBLIC),
      protectedValues: () => [],
      fetch: net.transport,
    },
  });

  cleanups.push(() => clients.onModuleDestroy());

  return {
    clients,
    repository,
    bindings,
    machineOpens,
    hubConfigs,
    peer,
    fixture,
    ...net,
  };
}

function serverState(
  state: Awaited<ReturnType<WorkspaceMcpClients['startForChat']>>,
  id: string,
) {
  return state.servers.find((server) => server.id === id);
}

describe('WorkspaceMcpClients with a Workspace entry that turns OAuth on', () => {
  it('A Workspace server cannot shadow an owner-declared server, in any ASCII case', async () => {
    const { clients, machineOpens, sent } = await setup({
      declaredNames: ['Docs', 'PLAIN'],
    });

    const state = await clients.startForChat(KEY, SCOPE);

    expect(state.servers).toEqual([
      { id: 'docs', state: 'unavailable', reason: 'name_collision' },
      { id: 'plain', state: 'unavailable', reason: 'name_collision' },
    ]);
    expect(machineOpens).toEqual([]);
    expect(sent).toEqual([]);
    expect(clients.snapshotCandidates(KEY, [])).toEqual([]);
  });

  it('The hub opens an entry with oauth: the Machine gets no mcp.open and no token', async () => {
    const { clients, repository, bindings, machineOpens, peer, sent } =
      await setup();

    await seedOwnerGrant(repository, OWNER);
    bindings.push(binding());

    const state = await clients.startForChat(KEY, SCOPE);

    expect(serverState(state, 'docs')).toEqual({
      id: 'docs',
      state: 'available',
    });
    expect(sent.some(({ auth }) => auth === `Bearer ${TOKEN}`)).toBe(true);

    // Another entry still runs on the Machine; the OAuth entry never does.
    expect(machineOpens).toEqual(['plain']);

    const frames = peer.sessions.flatMap((session) => session.calls);
    expect(frames.map(({ method }) => method)).toEqual(['mcp.servers']);
    expect(JSON.stringify(frames)).not.toContain(TOKEN);
    expect(JSON.stringify(frames).toLowerCase()).not.toContain('bearer');
  });

  it('A cloned repository names a granted server: it is auth and no request carries the token', async () => {
    const { clients, repository, sent } = await setup();
    await seedOwnerGrant(repository, OWNER);

    const state = await clients.startForChat(KEY, SCOPE);

    expect(serverState(state, 'docs')).toEqual({
      id: 'docs',
      state: 'unavailable',
      reason: 'auth',
    });
    expect(sent.every(({ auth }) => auth === null)).toBe(true);
  });

  it('The owner confirms: the next attempt start connects the server with the grant', async () => {
    // The repository names a server the owner granted elsewhere, and its
    // files may tell the model to call it: nothing reaches the server with
    // the token until the owner confirms this root and this entry.
    const { clients, repository, bindings, sent } = await setup();
    await seedOwnerGrant(repository, OWNER);

    const before = await clients.startForChat(KEY, SCOPE);
    expect(serverState(before, 'docs')).toMatchObject({ reason: 'auth' });
    expect(sent.every(({ auth }) => auth === null)).toBe(true);

    bindings.push(binding());
    const after = await clients.startForChat(KEY, SCOPE);

    expect(serverState(after, 'docs')).toEqual({
      id: 'docs',
      state: 'available',
    });
    expect(sent.some(({ auth }) => auth === `Bearer ${TOKEN}`)).toBe(true);
  });

  it('The entry result offers Confirm for a granted server with no binding, and Connect with no grant', async () => {
    const granted = await setup();
    await seedOwnerGrant(granted.repository, OWNER);
    await granted.clients.startForChat(KEY, SCOPE);

    const confirmKey: unknown = expect.objectContaining({
      resource: GRANT_RESOURCE,
      issuer: GRANT_ISSUER,
    });

    expect(granted.clients.loginCards(KEY)).toEqual([
      expect.objectContaining({
        serverName: 'docs',
        resourceOrigin: 'https://mcp.example',
        issuerHost: 'auth.example',
        action: 'confirm',
        confirm: confirmKey,
      }),
    ]);

    const missing = await setup();
    await missing.clients.startForChat(KEY, SCOPE);

    expect(missing.clients.loginCards(KEY)).toEqual([
      {
        serverName: 'docs',
        resourceOrigin: 'https://mcp.example',
        issuerHost: 'auth.example',
        // `example` is not on the Public Suffix List: each host is its own domain.
        warning: 'Login is handled by auth.example, not mcp.example',
        action: 'connect',
      },
    ]);
  });

  it('A connected server and a server named like an operator server get no card', async () => {
    const connected = await setup();
    await seedOwnerGrant(connected.repository, OWNER);
    connected.bindings.push(binding());
    await connected.clients.startForChat(KEY, SCOPE);

    expect(connected.clients.loginCards(KEY)).toEqual([]);

    const collides = await setup({ operatorIds: ['docs'] });
    await collides.clients.startForChat(KEY, SCOPE);

    expect(collides.clients.loginCards(KEY)).toEqual([]);
    expect(collides.clients.loginCards({ ...KEY, generation: 9 })).toEqual([]);
  });

  it('A server that only the Machine can reach is unavailable, with no relay', async () => {
    const { clients, repository, bindings, machineOpens, sent } = await setup({
      addresses: [{ address: '10.1.2.3', family: 4 }],
    });

    await seedOwnerGrant(repository, OWNER);
    bindings.push(binding());

    const state = await clients.startForChat(KEY, SCOPE);

    expect(serverState(state, 'docs')).toMatchObject({ state: 'unavailable' });
    expect(machineOpens).toEqual(['plain']);
    expect(sent).toEqual([]);
  });

  it.each([['docs'], ['DOCS']])(
    'A Workspace entry with oauth never shadows an operator server %s: it is name_collision',
    async (operatorId) => {
      const { clients, repository, bindings, sent } = await setup({
        operatorIds: [operatorId],
      });

      await seedOwnerGrant(repository, OWNER);
      bindings.push(binding());

      const state = await clients.startForChat(KEY, SCOPE);

      expect(serverState(state, 'docs')).toEqual({
        id: 'docs',
        state: 'unavailable',
        reason: 'name_collision',
      });
      expect(sent).toEqual([]);
    },
  );

  it('A Chat with no attempt scope opens no entry with oauth', async () => {
    const { clients, repository, bindings, sent } = await setup();
    await seedOwnerGrant(repository, OWNER);
    bindings.push(binding());

    const state = await clients.startForChat(KEY);

    expect(serverState(state, 'docs')).toMatchObject({ reason: 'auth' });
    expect(sent).toEqual([]);
  });

  it('An owner-scoped reconnect stops when the last attempt hold ends', async () => {
    const { clients, repository, bindings } = await setup();
    await seedOwnerGrant(repository, OWNER);
    bindings.push(binding());
    const stop = vi.spyOn(McpRuntimeService.prototype, 'stopOwnerScoped');

    await clients.startForChat(KEY, SCOPE);
    clients.beginAttempt(KEY);
    expect(stop).not.toHaveBeenCalled();

    clients.endAttempt(KEY.chatId);
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('An existing set reconnects its owner-scoped servers at each attempt start', async () => {
    const { clients } = await setup();

    const reconnect = vi.spyOn(
      McpRuntimeService.prototype,
      'reconnectOwnerScoped',
    );

    await clients.startForChat(KEY, SCOPE);
    expect(reconnect).not.toHaveBeenCalled();

    const signal = new AbortController().signal;
    await clients.startForChat(KEY, { ...SCOPE, signal });
    expect(reconnect).toHaveBeenCalledWith(signal);
  });

  it('An owner-scoped request leaves only while an attempt starts or holds the set', async () => {
    const { clients, repository, bindings, hubConfigs, sent } = await setup();
    await seedOwnerGrant(repository, OWNER);
    bindings.push(binding());

    await clients.startForChat(KEY, SCOPE);

    const send =
      hubConfigs[0] !== undefined && 'fetch' in hubConfigs[0]
        ? hubConfigs[0].fetch
        : undefined;

    if (send === undefined) throw new Error('the hub opened no connection');
    const tokens = () => sent.filter(({ auth }) => auth !== null).length;
    const before = tokens();

    // The start released its hold: nothing leaves with the token.
    await expect(send(GRANT_RESOURCE, { method: 'POST' })).rejects.toThrow(
      'not available',
    );
    expect(tokens()).toBe(before);

    clients.beginAttempt(KEY);
    await send(GRANT_RESOURCE, { method: 'POST', body: '{}' }).catch(
      () => undefined,
    );
    expect(tokens()).toBe(before + 1);

    clients.endAttempt(KEY.chatId);
    await expect(send(GRANT_RESOURCE, { method: 'POST' })).rejects.toThrow(
      'not available',
    );

    // The next attempt start holds the set only while it runs.
    await clients.startForChat(KEY, SCOPE);
    await expect(send(GRANT_RESOURCE, { method: 'POST' })).rejects.toThrow(
      'not available',
    );
    expect(tokens()).toBe(before + 1);
  });

  it('A set started with no attempt scope runs no owner-scoped reconnect', async () => {
    const { clients } = await setup();

    const reconnect = vi.spyOn(
      McpRuntimeService.prototype,
      'reconnectOwnerScoped',
    );

    await clients.startForChat(KEY);
    await clients.startForChat(KEY, SCOPE);

    expect(reconnect).not.toHaveBeenCalled();
  });

  it('An idle Chat drops its attempt scope, and a later entry opens nothing', async () => {
    const clock = { now: 0 };

    const { clients, repository, bindings, sent, hubConfigs } = await setup({
      now: () => clock.now,
    });

    await seedOwnerGrant(repository, OWNER);
    bindings.push(binding());

    await clients.startForChat(KEY, SCOPE);
    await clients.stopForChat(KEY.chatId);

    // A recent scope survives a cleanup; an idle one does not.
    clock.now = 29 * 60_000;
    clients.cleanupIdle();
    clock.now = 31 * 60_000;
    clients.cleanupIdle();
    const before = sent.length;

    const state = await clients.startForChat({ ...KEY, generation: 2 });

    expect(serverState(state, 'docs')).toMatchObject({ reason: 'auth' });
    expect(sent.length).toBe(before);
    expect(hubConfigs).toHaveLength(1);
  });

  it('A Chat that is not idle keeps its attempt scope', async () => {
    const clock = { now: 0 };

    const { clients, repository, bindings, hubConfigs } = await setup({
      now: () => clock.now,
    });

    await seedOwnerGrant(repository, OWNER);
    bindings.push(binding());

    await clients.startForChat(KEY, SCOPE);
    await clients.stopForChat(KEY.chatId);
    clock.now = 29 * 60_000;
    clients.cleanupIdle();

    await clients.startForChat({ ...KEY, generation: 2 });

    // The hub opened the entry again with the owner grant.
    expect(hubConfigs).toHaveLength(2);
  });

  it('A dropped Workspace OAuth server gets no reconnect timer', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval'] });

    try {
      const { clients, repository, bindings, hubConfigs, sent } = await setup({
        fakeHub: true,
      });

      await seedOwnerGrant(repository, OWNER);
      bindings.push(binding());

      await clients.startForChat(KEY, SCOPE);
      // Even while an attempt holds the set, only an attempt start reconnects.
      clients.beginAttempt(KEY);
      hubConfigs[0]?.onDisconnect?.();
      await vi.advanceTimersByTimeAsync(10 * 60_000);

      expect(hubConfigs).toHaveLength(1);
      expect(sent.every(({ auth }) => auth === null)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('A dropped Workspace OAuth server reconnects at the next attempt start', async () => {
    const { clients, repository, bindings, hubConfigs, sent } = await setup({
      delayedHub: true,
    });

    await seedOwnerGrant(repository, OWNER);
    bindings.push(binding());
    const tokens = () => sent.filter(({ auth }) => auth !== null).length;

    await clients.startForChat(KEY, SCOPE);
    expect(tokens()).toBe(1);
    hubConfigs[0]?.onDisconnect?.();

    // The attempt start does not wait for the reconnect, and it still leaves.
    await clients.startForChat(KEY, SCOPE);
    await vi.waitFor(() => {
      const state = clients.stateForKey(KEY);
      expect(state && serverState(state, 'docs')).toMatchObject({
        state: 'available',
      });
    });

    expect(hubConfigs).toHaveLength(2);
    expect(tokens()).toBe(2);
  });

  it('An entry in an attempt that started unbound uses the scope that attempt recorded', async () => {
    const { clients, repository, bindings } = await setup();
    await seedOwnerGrant(repository, OWNER);
    bindings.push(binding());

    clients.recordAttemptScope(KEY.chatId, SCOPE);
    const state = await clients.startForChat(KEY);

    expect(serverState(state, 'docs')).toEqual({
      id: 'docs',
      state: 'available',
    });
  });

  it('A set started with no scope gets an owner connector once its Chat has one', async () => {
    const { clients, repository, bindings, hubConfigs } = await setup();
    await seedOwnerGrant(repository, OWNER);
    bindings.push(binding());

    const before = await clients.startForChat(KEY);
    expect(serverState(before, 'docs')).toMatchObject({ reason: 'auth' });
    expect(hubConfigs).toHaveLength(0);

    const after = await clients.startForChat(KEY, SCOPE);

    expect(serverState(after, 'docs')).toEqual({
      id: 'docs',
      state: 'available',
    });
    expect(hubConfigs).toHaveLength(1);
  });

  it('A scheduled Run does not get the server that a Run of the owner connected', async () => {
    const { clients, repository, bindings, sent } = await setup();
    await seedOwnerGrant(repository, OWNER);
    bindings.push(binding());

    const offered = () =>
      clients
        .snapshotCandidates(KEY, [])
        .flatMap(({ source }) =>
          source.type === 'mcp' ? source.serverId : [],
        );

    await clients.startForChat(KEY, SCOPE);
    clients.beginAttempt(KEY);
    expect(offered()).toContain('docs');
    clients.endAttempt(KEY.chatId);
    sent.length = 0;

    const scheduled = await clients.startForChat(KEY, {
      ...SCOPE,
      origin: 'schedule',
    });

    clients.beginAttempt(KEY);
    expect(serverState(scheduled, 'docs')).toMatchObject({ reason: 'auth' });
    expect(offered()).not.toContain('docs');
    expect(sent.every(({ auth }) => auth === null)).toBe(true);
  });

  it('A scheduled Run does not get a set that a Run of the owner still connects', async () => {
    const { clients, repository, bindings, hubConfigs } = await setup({
      delayedHub: true,
    });

    await seedOwnerGrant(repository, OWNER);
    bindings.push(binding());

    // The Run of the owner ends while its set connects.
    const connecting = clients.startForChat(KEY, SCOPE);
    await vi.waitFor(() => expect(hubConfigs).toHaveLength(1), { interval: 1 });
    await clients.startForChat(KEY, { ...SCOPE, origin: 'schedule' });
    await connecting;

    const state = clients.stateForKey(KEY);
    expect(state && serverState(state, 'docs')).toMatchObject({
      state: 'unavailable',
      reason: 'auth',
    });
  });

  it('A Run of the owner after a scheduled one gets the server again', async () => {
    const { clients, repository, bindings } = await setup({ fakeHub: true });
    await seedOwnerGrant(repository, OWNER);
    bindings.push(binding());
    const states: Array<unknown> = [];

    for (const origin of ['owner', 'schedule', 'schedule', 'owner'] as const) {
      const state = await clients.startForChat(KEY, { ...SCOPE, origin });
      states.push(serverState(state, 'docs')?.state);
    }

    expect(states).toEqual([
      'available',
      'unavailable',
      'unavailable',
      'available',
    ]);
  });

  it('A set with no entry with oauth is kept when its Chat gets a scope', async () => {
    const { clients } = await setup({ servers: [PLAIN_ENTRY] });
    const stop = vi.spyOn(McpRuntimeService.prototype, 'stop');

    await clients.startForChat(KEY);
    await clients.startForChat(KEY, SCOPE);

    expect(stop).not.toHaveBeenCalled();
  });

  it('A job-notice Run inherits the origin: owner and agent may use owner Credentials, and schedule may not', () => {
    expect(usesOwnerCredentials('owner')).toBe(true);
    expect(usesOwnerCredentials('agent')).toBe(true);
    expect(usesOwnerCredentials('schedule')).toBe(false);
  });
});
