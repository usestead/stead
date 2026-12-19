import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  McpRuntimeService,
  type McpRuntimeClient,
  type McpRuntimeClientFactory,
} from './mcp-runtime.service';
import { DISCOVERY_DEADLINE_MS } from './client/mcp-server-client';
import type {
  McpOAuthConnector,
  McpOAuthOpening,
} from './oauth/operator-connector';

const RESOURCE = 'https://docs.example.test/mcp';
const DOCS = { docs: { url: RESOURCE, oauth: {} } };
const MINUTE_MS = 60_000;

type Connection = Extract<McpOAuthOpening, { kind: 'connection' }>;

function connection(
  fingerprint: string,
  lost = () => false,
  authFingerprint = () => fingerprint,
): Connection {
  return {
    kind: 'connection',
    resource: RESOURCE,
    fingerprint,
    fetch: vi.fn<typeof fetch>(),
    protectedValues: () => ['token-value-0000000000'],
    lostAccess: lost,
    authFingerprint,
    dispose: vi.fn(),
  };
}

function authOpening(fingerprint: string): McpOAuthOpening {
  return { kind: 'auth', resource: RESOURCE, fingerprint };
}

/** A connector whose openings and fingerprint are set by the test. */
function fakeConnector(first: McpOAuthOpening) {
  const state = { opening: first, fingerprint: 'grants-1' };

  const open = vi.fn<McpOAuthConnector['open']>(() =>
    Promise.resolve(state.opening),
  );

  const fingerprint = vi.fn<McpOAuthConnector['fingerprint']>(() =>
    Promise.resolve(state.fingerprint),
  );

  const dispose = vi.fn();

  return {
    state,
    open,
    fingerprint,
    dispose,
    connector: { open, fingerprint, dispose },
  };
}

function client(): McpRuntimeClient & {
  readonly close: ReturnType<typeof vi.fn<McpRuntimeClient['close']>>;
} {
  return {
    discover: vi.fn(() => Promise.resolve({ tools: [], refused: [] })),
    close: vi.fn(() => Promise.resolve()),
  };
}

function runtimeOf(
  connector: McpOAuthConnector,
  clientFactory: McpRuntimeClientFactory = () => Promise.resolve(client()),
  servers: ConstructorParameters<typeof McpRuntimeService>[0] = DOCS,
) {
  return new McpRuntimeService(servers, { clientFactory, oauth: connector });
}

function stateOf(runtime: McpRuntimeService) {
  return runtime.snapshotServerStates()[0];
}

/** Stops a runtime whose pending connection ignores cancellation, under fake timers. */
async function stopUnderFakeTimers(runtime: McpRuntimeService) {
  const stopping = runtime.stop();
  await vi.advanceTimersByTimeAsync(5000);
  await stopping;
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('an operator server with oauth on and a grant', () => {
  it('An operator entry turns OAuth on: it connects with the fetch of the grant', async () => {
    const opening = connection('grants-1');
    const { connector } = fakeConnector(opening);

    const factory = vi.fn<McpRuntimeClientFactory>(() =>
      Promise.resolve(client()),
    );

    const runtime = runtimeOf(connector, factory);

    await runtime.start();

    const config = factory.mock.calls[0]?.[0];
    expect(config).toMatchObject({ serverId: 'docs', url: RESOURCE });
    expect(config).toHaveProperty('fetch', opening.fetch);
    expect(config).toHaveProperty(
      'liveProtectedValues',
      opening.protectedValues,
    );
    expect(stateOf(runtime)).toStrictEqual({
      serverId: 'docs',
      state: 'available',
    });

    await runtime.stop();
  });

  it('passes the fetch to no other server', async () => {
    const { connector } = fakeConnector(connection('grants-1'));

    const factory = vi.fn<McpRuntimeClientFactory>(() =>
      Promise.resolve(client()),
    );

    const runtime = runtimeOf(connector, factory, {
      ...DOCS,
      plain: { url: 'https://plain.example.test/mcp' },
    });

    await runtime.start();

    const plain = factory.mock.calls.find(
      ([config]) => config.serverId === 'plain',
    );

    expect(plain?.[0]).not.toHaveProperty('fetch');

    await runtime.stop();
  });

  it('closes the connection sockets when its client closes', async () => {
    const opening = connection('grants-1');
    const { connector } = fakeConnector(opening);
    const runtime = runtimeOf(connector);

    await runtime.start();
    expect(opening.dispose).not.toHaveBeenCalled();

    await runtime.stop();

    expect(opening.dispose).toHaveBeenCalledTimes(1);
  });

  it('closes the connection sockets when the client fails to connect', async () => {
    vi.useFakeTimers();
    const opening = connection('grants-1');
    const { connector } = fakeConnector(opening);

    const runtime = runtimeOf(connector, () =>
      Promise.reject(new Error('refused')),
    );

    await runtime.start();

    expect(opening.dispose).toHaveBeenCalledTimes(1);
    expect(stateOf(runtime)).toMatchObject({ reason: 'source_disconnected' });

    await runtime.stop();
  });

  it('backs off as usual when discovery fails, and is not auth', async () => {
    vi.useFakeTimers();
    const { connector, open } = fakeConnector(connection('grants-1'));
    open.mockRejectedValueOnce(new Error('metadata unreachable'));

    const factory = vi.fn<McpRuntimeClientFactory>(() =>
      Promise.resolve(client()),
    );

    const runtime = new McpRuntimeService(DOCS, {
      clientFactory: factory,
      oauth: connector,
      random: () => 1,
    });

    await runtime.start();

    expect(stateOf(runtime)).toMatchObject({ reason: 'source_disconnected' });
    expect(vi.getTimerCount()).toBeGreaterThan(0);

    await vi.advanceTimersByTimeAsync(2000);

    expect(stateOf(runtime)).toStrictEqual({
      serverId: 'docs',
      state: 'available',
    });

    await runtime.stop();
  });
});

describe('an operator server with oauth on and no usable grant', () => {
  it('A server with no login is withdrawn: auth, no tool, no client, and No reconnect timer runs', async () => {
    vi.useFakeTimers();

    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);

    const { connector } = fakeConnector(authOpening('none'));

    const factory = vi.fn<McpRuntimeClientFactory>(() =>
      Promise.resolve(client()),
    );

    const runtime = runtimeOf(connector, factory);

    await runtime.start();
    await vi.advanceTimersByTimeAsync(10 * MINUTE_MS);

    expect(stateOf(runtime)).toStrictEqual({
      serverId: 'docs',
      state: 'unavailable',
      reason: 'auth',
    });
    expect(runtime.snapshotCandidatesForServer('docs')).toStrictEqual([]);
    expect(factory).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    expect(warn.mock.calls.map(([line]) => String(line))).toStrictEqual([
      'MCP server "docs" needs an OAuth login: run mcp:login docs',
    ]);

    await runtime.stop();
  });

  it('logs the login command once for a server that stays in auth', async () => {
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);

    const { connector, state } = fakeConnector(authOpening('none'));
    const runtime = runtimeOf(connector);

    await runtime.start();
    state.fingerprint = 'grants-2';
    await runtime.reconnectChangedGrants();

    expect(warn).toHaveBeenCalledTimes(1);

    await runtime.stop();
  });

  it('keeps the other servers available', async () => {
    const { connector } = fakeConnector(authOpening('none'));

    const runtime = runtimeOf(connector, () => Promise.resolve(client()), {
      ...DOCS,
      plain: { url: 'https://plain.example.test/mcp' },
    });

    await runtime.start();

    expect(runtime.snapshotServerStates()).toStrictEqual([
      { serverId: 'docs', state: 'unavailable', reason: 'auth' },
      { serverId: 'plain', state: 'available' },
    ]);

    await runtime.stop();
  });
});

describe('lost access', () => {
  it('An auth server has no reconnect timer: a failing initialize with lost access', async () => {
    vi.useFakeTimers();
    let lost = false;

    const { connector, open } = fakeConnector(
      connection('grants-1', () => lost),
    );

    const runtime = runtimeOf(connector, () => {
      lost = true;

      return Promise.reject(new Error('401'));
    });

    await runtime.start();
    await vi.advanceTimersByTimeAsync(10 * MINUTE_MS);

    expect(stateOf(runtime)).toStrictEqual({
      serverId: 'docs',
      state: 'unavailable',
      reason: 'auth',
    });
    expect(open).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);

    await runtime.stop();
  });

  it('makes a server that fails after it was ready auth with no reconnect timer', async () => {
    vi.useFakeTimers();
    let lost = false;

    const { connector, open } = fakeConnector(
      connection('grants-1', () => lost),
    );

    let disconnect: () => void = () => undefined;

    const runtime = runtimeOf(connector, (config) => {
      disconnect = () => config.onDisconnect?.();

      return Promise.resolve(client());
    });

    await runtime.start();
    lost = true;
    disconnect();
    await vi.advanceTimersByTimeAsync(10 * MINUTE_MS);

    expect(stateOf(runtime)).toStrictEqual({
      serverId: 'docs',
      state: 'unavailable',
      reason: 'auth',
    });
    expect(open).toHaveBeenCalledTimes(1);

    await runtime.stop();
  });

  it('Its own needs_login write is no change: nothing reconnects', async () => {
    let lost = false;

    const { connector, open, fingerprint } = fakeConnector(
      connection('grants-1', () => lost),
    );

    const runtime = runtimeOf(connector, () => {
      lost = true;

      return Promise.reject(new Error('401'));
    });

    await runtime.start();
    await runtime.reconnectChangedGrants();

    expect(fingerprint).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledTimes(1);

    await runtime.stop();
  });

  it.each([
    [
      'A login after the failed request read its grant reconnects at the next attempt start',
      'grants-2',
      2,
    ],
    ['No login since the failed request reconnects nothing', 'grants-1', 1],
  ])('%s', async (_name, now, opens) => {
    let lost = false;

    // The connection opened at grants-0; the failed request used grants-1.
    const { connector, open, state } = fakeConnector(
      connection(
        'grants-0',
        () => lost,
        () => 'grants-1',
      ),
    );

    const runtime = runtimeOf(connector, () => {
      lost = true;

      return Promise.reject(new Error('401'));
    });

    await runtime.start();
    state.fingerprint = now;
    await runtime.reconnectChangedGrants();

    expect(open).toHaveBeenCalledTimes(opens);

    await runtime.stop();
  });

  it('keeps other failures on the usual reconnect path', async () => {
    vi.useFakeTimers();
    const { connector } = fakeConnector(connection('grants-1'));
    let attempts = 0;

    const runtime = new McpRuntimeService(DOCS, {
      oauth: connector,
      random: () => 1,
      clientFactory: () =>
        ++attempts === 1
          ? Promise.reject(new Error('down'))
          : Promise.resolve(client()),
    });

    await runtime.start();
    expect(stateOf(runtime)).toMatchObject({ reason: 'source_disconnected' });

    await vi.advanceTimersByTimeAsync(2000);

    expect(stateOf(runtime)).toStrictEqual({
      serverId: 'docs',
      state: 'available',
    });

    await runtime.stop();
  });
});

describe('reconnectChangedGrants', () => {
  it('reads nothing when no server is in auth', async () => {
    const { connector, fingerprint } = fakeConnector(connection('grants-1'));
    const runtime = runtimeOf(connector);

    await runtime.start();
    await runtime.reconnectChangedGrants();

    expect(fingerprint).not.toHaveBeenCalled();

    await runtime.stop();
  });

  it('A grant appears: the server reconnects before the catalog is read, so An operator server connects after a login', async () => {
    const { connector, state, open } = fakeConnector(authOpening('none'));

    const factory = vi.fn<McpRuntimeClientFactory>(() =>
      Promise.resolve(client()),
    );

    const runtime = runtimeOf(connector, factory);

    await runtime.start();
    expect(factory).not.toHaveBeenCalled();

    state.fingerprint = 'grants-after-login';
    state.opening = connection('grants-after-login');
    await runtime.reconnectChangedGrants();

    expect(stateOf(runtime)).toStrictEqual({
      serverId: 'docs',
      state: 'available',
    });
    expect(open).toHaveBeenCalledTimes(2);

    await runtime.stop();
  });

  it('leaves no wait timer behind when the reconnect is quick', async () => {
    vi.useFakeTimers();
    const { connector, state } = fakeConnector(authOpening('none'));
    const runtime = runtimeOf(connector);

    await runtime.start();
    state.fingerprint = 'grants-2';
    state.opening = connection('grants-2');
    await runtime.reconnectChangedGrants();

    // Only the periodic discovery of the ready server is pending.
    expect(vi.getTimerCount()).toBe(1);

    await runtime.stop();
  });

  it('A login under a new issuer applies: it discovers again', async () => {
    const { connector, state, open } = fakeConnector(authOpening('issuer-a:1'));
    const runtime = runtimeOf(connector);

    await runtime.start();
    state.fingerprint = 'issuer-a:1,issuer-b:1';
    state.opening = connection(state.fingerprint);
    await runtime.reconnectChangedGrants();

    expect(open).toHaveBeenCalledTimes(2);
    expect(stateOf(runtime)).toStrictEqual({
      serverId: 'docs',
      state: 'available',
    });

    await runtime.stop();
  });

  it('A refresh by another server is no change: grants as they were reconnect nothing', async () => {
    const { connector, open } = fakeConnector(authOpening('grants-1'));
    const runtime = runtimeOf(connector);

    await runtime.start();
    await runtime.reconnectChangedGrants();

    expect(open).toHaveBeenCalledTimes(1);
    expect(stateOf(runtime)).toMatchObject({ reason: 'auth' });

    await runtime.stop();
  });

  it('A changed grant reconnects before the catalog: every changed server at once', async () => {
    const { connector, state } = fakeConnector(authOpening('none'));
    const gates: Array<() => void> = [];

    const factory = vi.fn<McpRuntimeClientFactory>(
      () =>
        new Promise((resolve) => {
          gates.push(() => resolve(client()));
        }),
    );

    const runtime = runtimeOf(connector, factory, {
      docs: { url: RESOURCE, oauth: {} },
      wiki: { url: 'https://wiki.example.test/mcp', oauth: {} },
    });

    await runtime.start();
    state.fingerprint = 'grants-2';
    state.opening = connection('grants-2');

    const attempt = runtime.reconnectChangedGrants();
    await vi.waitFor(() => expect(factory).toHaveBeenCalledTimes(2));

    for (const open of gates) open();
    await attempt;

    expect(
      runtime.snapshotServerStates().map((server) => server.state),
    ).toStrictEqual(['available', 'available']);

    await runtime.stop();
  });

  it('A slow reconnect does not hold the attempt: no longer than the connect deadline, and the reconnect goes on', async () => {
    vi.useFakeTimers();

    const { connector, state, fingerprint } = fakeConnector(
      authOpening('none'),
    );

    let finish: () => void = () => undefined;

    const runtime = runtimeOf(
      connector,
      () =>
        new Promise((resolve) => {
          finish = () => resolve(client());
        }),
    );

    await runtime.start();
    state.fingerprint = 'grants-2';
    state.opening = connection('grants-2');

    let waited = true;

    const attempt = runtime.reconnectChangedGrants().then(() => {
      waited = false;
    });

    await vi.advanceTimersByTimeAsync(DISCOVERY_DEADLINE_MS - 1);
    expect(waited).toBe(true);

    await vi.advanceTimersByTimeAsync(1);
    await attempt;

    expect(stateOf(runtime)).toMatchObject({ reason: 'auth' });

    // The reconnect is still in flight: a second attempt reads and starts nothing.
    fingerprint.mockClear();
    await runtime.reconnectChangedGrants();
    expect(fingerprint).not.toHaveBeenCalled();

    finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(stateOf(runtime)).toStrictEqual({
      serverId: 'docs',
      state: 'available',
    });

    // The server is ready: a later attempt reads nothing and starts nothing.
    fingerprint.mockClear();
    state.fingerprint = 'grants-3';
    await runtime.reconnectChangedGrants();
    expect(fingerprint).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(1);

    await runtime.stop();
  });

  it('A failed reconnect does not wait again, and retries in the background', async () => {
    vi.useFakeTimers();
    const { connector, state, open } = fakeConnector(authOpening('none'));
    let attempts = 0;

    const runtime = new McpRuntimeService(DOCS, {
      oauth: connector,
      random: () => 1,
      clientFactory: () =>
        ++attempts === 1
          ? Promise.reject(new Error('down'))
          : Promise.resolve(client()),
    });

    await runtime.start();
    state.fingerprint = 'grants-2';
    state.opening = connection('grants-2');
    await runtime.reconnectChangedGrants();

    expect(stateOf(runtime)).toMatchObject({ reason: 'source_disconnected' });
    open.mockClear();
    await runtime.reconnectChangedGrants();
    expect(open).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(2000);
    expect(stateOf(runtime)).toStrictEqual({
      serverId: 'docs',
      state: 'available',
    });

    await runtime.stop();
  });

  it('keeps a server in auth when the fingerprint cannot be read', async () => {
    const { connector, fingerprint, open } = fakeConnector(
      authOpening('grants-1'),
    );

    const runtime = runtimeOf(connector);

    await runtime.start();
    fingerprint.mockRejectedValueOnce(new Error('database unavailable'));
    await runtime.reconnectChangedGrants();

    expect(open).toHaveBeenCalledTimes(1);
    expect(stateOf(runtime)).toMatchObject({ reason: 'auth' });

    await runtime.stop();
  });

  it('lets a concurrent attempt wait for the reconnect already in flight, within the same deadline', async () => {
    vi.useFakeTimers();
    const { connector, state } = fakeConnector(authOpening('none'));
    let finish: () => void = () => undefined;

    const runtime = runtimeOf(
      connector,
      () =>
        new Promise((resolve) => {
          finish = () => resolve(client());
        }),
    );

    await runtime.start();
    state.fingerprint = 'grants-2';
    state.opening = connection('grants-2');

    const first = runtime.reconnectChangedGrants();
    await vi.advanceTimersByTimeAsync(10_000);

    let secondDone = false;

    const second = runtime.reconnectChangedGrants().then(() => {
      secondDone = true;
    });

    await vi.advanceTimersByTimeAsync(1);
    expect(secondDone).toBe(false);

    finish();
    await Promise.all([first, second]);

    expect(stateOf(runtime)).toStrictEqual({
      serverId: 'docs',
      state: 'available',
    });

    await runtime.stop();
  });

  it('stops a concurrent attempt at the deadline of the first, not 30 seconds after its own start', async () => {
    vi.useFakeTimers();
    const { connector, state } = fakeConnector(authOpening('none'));
    const runtime = runtimeOf(connector, () => new Promise(() => undefined));

    await runtime.start();
    state.fingerprint = 'grants-2';
    state.opening = connection('grants-2');

    const first = runtime.reconnectChangedGrants();
    await vi.advanceTimersByTimeAsync(20_000);

    let secondDone = false;

    const second = runtime.reconnectChangedGrants().then(() => {
      secondDone = true;
    });

    await vi.advanceTimersByTimeAsync(DISCOVERY_DEADLINE_MS - 20_000);
    await Promise.all([first, second]);

    expect(secondDone).toBe(true);

    await stopUnderFakeTimers(runtime);
  });

  it('does not wait for a connect whose operation ended in a disconnect', async () => {
    vi.useFakeTimers();
    let lost = false;
    const { connector, state } = fakeConnector(authOpening('none'));
    let disconnect: () => void = () => undefined;

    const runtime = runtimeOf(connector, (config) => {
      disconnect = () => config.onDisconnect?.();

      return Promise.resolve({
        discover: () => new Promise<never>(() => undefined),
        close: vi.fn(() => Promise.resolve()),
      });
    });

    await runtime.start();
    state.fingerprint = 'grants-2';
    state.opening = connection('grants-2', () => lost);

    const first = runtime.reconnectChangedGrants();
    await vi.advanceTimersByTimeAsync(1000);

    // The client is up and its discovery hangs; then access is lost.
    lost = true;
    disconnect();
    await vi.advanceTimersByTimeAsync(0);

    expect(stateOf(runtime)).toMatchObject({ reason: 'auth' });

    // The grants are as the server last saw them: nothing starts, and the
    // ended operation's connect is not waited for.
    let secondDone = false;

    const second = runtime.reconnectChangedGrants().then(() => {
      secondDone = true;
    });

    await vi.advanceTimersByTimeAsync(1);
    expect(secondDone).toBe(true);

    await vi.advanceTimersByTimeAsync(DISCOVERY_DEADLINE_MS);
    await Promise.all([first, second]);
    await stopUnderFakeTimers(runtime);
  });

  it('does not wait when the attempt was cancelled, during the wait or before it', async () => {
    vi.useFakeTimers();
    const { connector, state } = fakeConnector(authOpening('none'));
    const runtime = runtimeOf(connector, () => new Promise(() => undefined));

    await runtime.start();
    state.fingerprint = 'grants-2';
    state.opening = connection('grants-2');

    const cancelled = new AbortController();
    let done = false;

    const attempt = runtime
      .reconnectChangedGrants(cancelled.signal)
      .then(() => {
        done = true;
      });

    await vi.advanceTimersByTimeAsync(100);
    expect(done).toBe(false);

    cancelled.abort();
    await attempt;
    expect(done).toBe(true);

    await expect(
      runtime.reconnectChangedGrants(AbortSignal.abort()),
    ).resolves.toBeUndefined();

    await stopUnderFakeTimers(runtime);
  });

  it('Known outage does not delay a turn: a server in a usual reconnect is neither read nor waited for', async () => {
    vi.useFakeTimers();

    const { connector, open, fingerprint } = fakeConnector(
      connection('grants-1'),
    );

    const runtime = runtimeOf(connector, () =>
      Promise.reject(new Error('down')),
    );

    await runtime.start();
    open.mockClear();

    await expect(runtime.reconnectChangedGrants()).resolves.toBeUndefined();

    expect(open).not.toHaveBeenCalled();
    expect(fingerprint).not.toHaveBeenCalled();

    await runtime.stop();
  });

  it('closes what the grant access owns when the runtime stops', async () => {
    const { connector, dispose } = fakeConnector(authOpening('none'));
    const runtime = runtimeOf(connector);

    await runtime.start();
    await runtime.stop();

    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it('does nothing without a grant source', async () => {
    const runtime = new McpRuntimeService(DOCS, {
      clientFactory: () => Promise.resolve(client()),
    });

    await runtime.start();
    await runtime.reconnectChangedGrants();

    expect(stateOf(runtime)).toMatchObject({ reason: 'auth' });

    await runtime.stop();
  });

  it('does nothing after shutdown', async () => {
    const { connector, fingerprint } = fakeConnector(authOpening('none'));
    const runtime = runtimeOf(connector);

    await runtime.start();
    await runtime.stop();
    await runtime.reconnectChangedGrants();

    expect(fingerprint).not.toHaveBeenCalled();
  });

  it('closes the sockets of an opening that went stale', async () => {
    const { connector, open } = fakeConnector(connection('grants-1'));
    const stale = connection('grants-1');
    const gate = Promise.withResolvers<McpOAuthOpening>();
    open.mockReturnValueOnce(gate.promise);
    const runtime = runtimeOf(connector);

    const starting = runtime.start();
    await vi.waitFor(() => expect(open).toHaveBeenCalled());
    const stopping = runtime.stop();
    gate.resolve(stale);
    await Promise.all([starting, stopping]);

    expect(stale.dispose).toHaveBeenCalledTimes(1);
  });
});
