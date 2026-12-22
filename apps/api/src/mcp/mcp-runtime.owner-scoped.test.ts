import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  McpRuntimeService,
  type McpRuntimeClient,
  type McpRuntimeClientFactory,
} from './mcp-runtime.service';
import type {
  McpOAuthConnector,
  McpOAuthOpening,
} from './oauth/operator-connector';

const RESOURCE = 'https://docs.example.test/mcp';
const HOUR_MS = 60 * 60_000;

function connection(
  fingerprint: string,
): Extract<McpOAuthOpening, { kind: 'connection' }> {
  return {
    kind: 'connection',
    resource: RESOURCE,
    fingerprint,
    fetch: vi.fn<typeof fetch>(),
    protectedValues: () => [],
    lostAccess: () => false,
    authFingerprint: () => fingerprint,
    dispose: vi.fn(),
  };
}

function connectorOf(first: McpOAuthOpening) {
  const state = { opening: first, fingerprint: first.fingerprint };

  const open = vi.fn<McpOAuthConnector['open']>(() =>
    Promise.resolve(state.opening),
  );

  const connector: McpOAuthConnector = {
    open,
    fingerprint: () => Promise.resolve(state.fingerprint),
    dispose: () => undefined,
  };

  return { state, open, connector };
}

function client(): McpRuntimeClient {
  return {
    discover: vi.fn(() => Promise.resolve({ tools: [], refused: [] })),
    close: vi.fn(() => Promise.resolve()),
  };
}

/** A factory that records each config, so a test can drop the connection it made. */
function recordingFactory() {
  const disconnects: Array<() => void> = [];
  const clients: Array<McpRuntimeClient> = [];

  const factory = vi.fn<McpRuntimeClientFactory>((config) => {
    disconnects.push(() => config.onDisconnect?.());
    const made = client();
    clients.push(made);

    return Promise.resolve(made);
  });

  return { factory, disconnects, clients };
}

function ownerRuntime(
  connector: McpOAuthConnector,
  clientFactory: McpRuntimeClientFactory,
) {
  return new McpRuntimeService(
    { docs: { url: RESOURCE, oauth: {} } },
    { clientFactory, oauth: connector, ownerScoped: 'oauth' },
  );
}

/** An attempt start, up to the point where it builds its catalog. */
async function attemptStart(runtime: McpRuntimeService): Promise<void> {
  void (await runtime.reconnectOwnerScoped());
}

const stateOf = (runtime: McpRuntimeService) =>
  runtime.snapshotServerStates()[0];

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('an owner-scoped server', () => {
  it('An owner-scoped server reconnects only inside an attempt', async () => {
    vi.useFakeTimers();
    const { connector, open } = connectorOf(connection('grants-1'));
    const { factory, disconnects } = recordingFactory();
    const runtime = ownerRuntime(connector, factory);

    await runtime.start();
    disconnects[0]?.();
    await vi.advanceTimersByTimeAsync(10 * HOUR_MS);

    expect(open).toHaveBeenCalledTimes(1);
    expect(stateOf(runtime)).toMatchObject({ state: 'unavailable' });

    await attemptStart(runtime);
    await vi.advanceTimersByTimeAsync(0);

    expect(open).toHaveBeenCalledTimes(2);
    expect(stateOf(runtime)).toMatchObject({ state: 'available' });

    await runtime.stop();
  });

  it('A server that dropped while the Chat was idle is back before the catalog', async () => {
    vi.useFakeTimers();
    const { connector } = connectorOf(connection('grants-1'));
    const { factory, disconnects } = recordingFactory();
    const runtime = ownerRuntime(connector, factory);

    await runtime.start();
    disconnects[0]?.();
    factory.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1000));

      return client();
    });

    const atCatalog = attemptStart(runtime).then(() => stateOf(runtime));
    await vi.advanceTimersByTimeAsync(1000);

    await expect(atCatalog).resolves.toMatchObject({ state: 'available' });

    await runtime.stop();
  });

  it('waits at most 5 seconds for a dropped server, and once for each drop', async () => {
    vi.useFakeTimers();
    const { connector } = connectorOf(connection('grants-1'));
    const { factory, disconnects } = recordingFactory();
    const runtime = ownerRuntime(connector, factory);

    await runtime.start();
    disconnects[0]?.();
    factory.mockImplementation(() => new Promise(() => undefined));

    const settled = vi.fn();
    const starting = attemptStart(runtime).then(settled);

    await vi.advanceTimersByTimeAsync(4999);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await starting;
    expect(stateOf(runtime)).toMatchObject({ state: 'unavailable' });

    // The next attempt starts one more reconnect and does not wait for it.
    runtime.stopOwnerScoped();
    await attemptStart(runtime);
    expect(factory).toHaveBeenCalledTimes(3);

    runtime.stopOwnerScoped();
    const stopping = runtime.stop();
    await vi.advanceTimersByTimeAsync(5000);
    await stopping;
  });

  it('A cancelled attempt ends the wait for a dropped server', async () => {
    vi.useFakeTimers();
    const { connector } = connectorOf(connection('grants-1'));
    const { factory, disconnects } = recordingFactory();
    const runtime = ownerRuntime(connector, factory);
    const attempt = new AbortController();

    await runtime.start();
    disconnects[0]?.();
    factory.mockImplementation(() => new Promise(() => undefined));

    const starting = runtime.reconnectOwnerScoped(attempt.signal);
    attempt.abort();
    await expect(starting).resolves.toHaveLength(1);

    runtime.stopOwnerScoped();
    const stopping = runtime.stop();
    await vi.advanceTimersByTimeAsync(5000);
    await stopping;
  });

  it('does not wait for a server that never connected', async () => {
    vi.useFakeTimers();
    const { connector } = connectorOf(connection('grants-1'));

    const factory = vi.fn<McpRuntimeClientFactory>(() =>
      Promise.reject(new Error('offline')),
    );

    const runtime = ownerRuntime(connector, factory);

    await runtime.start();
    factory.mockImplementation(() => new Promise(() => undefined));
    await attemptStart(runtime);

    expect(factory).toHaveBeenCalledTimes(2);
    expect(stateOf(runtime)).toMatchObject({ state: 'unavailable' });

    runtime.stopOwnerScoped();
    const stopping = runtime.stop();
    await vi.advanceTimersByTimeAsync(5000);
    await stopping;
  });

  it('An idle owner set sends no refresh: no periodic discovery runs', async () => {
    vi.useFakeTimers();
    const { connector } = connectorOf(connection('grants-1'));
    const { factory, clients } = recordingFactory();
    const runtime = ownerRuntime(connector, factory);

    await runtime.start();
    await vi.advanceTimersByTimeAsync(5 * HOUR_MS);

    expect(clients[0]?.discover).toHaveBeenCalledTimes(1);

    await runtime.stop();
  });

  it('An owner-scoped server in auth with no change stays down', async () => {
    const { connector, open } = connectorOf({
      kind: 'auth',
      resource: RESOURCE,
      fingerprint: 'grants-1',
    });

    const runtime = ownerRuntime(connector, recordingFactory().factory);

    await runtime.start();
    await attemptStart(runtime);
    await attemptStart(runtime);

    expect(open).toHaveBeenCalledTimes(1);
    expect(stateOf(runtime)).toMatchObject({ reason: 'auth' });

    await runtime.stop();
  });

  it('A changed grant reconnects at attempt start, before the catalog', async () => {
    const { connector, state, open } = connectorOf({
      kind: 'auth',
      resource: RESOURCE,
      fingerprint: 'grants-1',
      login: { issuer: 'https://auth.example', action: 'connect' },
    });

    const runtime = ownerRuntime(connector, recordingFactory().factory);

    await runtime.start();
    state.fingerprint = 'grants-2';
    state.opening = connection('grants-2');
    await attemptStart(runtime);

    expect(open).toHaveBeenCalledTimes(2);
    expect(stateOf(runtime)).toMatchObject({ state: 'available' });
    // A connected server needs no card.
    expect(runtime.snapshotLogins()).toEqual([]);

    await runtime.stop();
  });

  it('An owner-scoped reconnect stops with its attempt, and the change stays pending', async () => {
    vi.useFakeTimers();

    const { connector, state, open } = connectorOf({
      kind: 'auth',
      resource: RESOURCE,
      fingerprint: 'grants-1',
    });

    const { factory } = recordingFactory();
    const runtime = ownerRuntime(connector, factory);

    await runtime.start();
    state.fingerprint = 'grants-2';
    state.opening = connection('grants-2');
    factory.mockImplementation(() => new Promise(() => undefined));

    // Short attempts in a row: each waits at most 30 s, then ends first.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const waiting = attemptStart(runtime);
      await vi.advanceTimersByTimeAsync(30_000);
      await waiting;
      runtime.stopOwnerScoped();

      expect(stateOf(runtime)).toMatchObject({ reason: 'auth' });
    }

    expect(open).toHaveBeenCalledTimes(4);

    factory.mockImplementation(() => Promise.resolve(client()));
    await attemptStart(runtime);

    expect(stateOf(runtime)).toMatchObject({ state: 'available' });

    const stopping = runtime.stop();
    await vi.advanceTimersByTimeAsync(5000);
    await stopping;
  });

  it('reconnects nothing after the runtime stopped', async () => {
    const { connector, open } = connectorOf(connection('grants-1'));
    const { factory, disconnects } = recordingFactory();
    const runtime = ownerRuntime(connector, factory);

    await runtime.start();
    disconnects[0]?.();
    await runtime.stop();
    await attemptStart(runtime);

    expect(open).toHaveBeenCalledTimes(1);
  });

  it('reconnects neither a ready server nor one whose connect is in flight', async () => {
    vi.useFakeTimers();
    const { connector, open } = connectorOf(connection('grants-1'));
    const { factory, disconnects } = recordingFactory();
    const runtime = ownerRuntime(connector, factory);

    await runtime.start();
    await attemptStart(runtime);
    expect(open).toHaveBeenCalledTimes(1);

    disconnects[0]?.();
    factory.mockImplementation(() => new Promise(() => undefined));
    const starting = attemptStart(runtime);
    await vi.advanceTimersByTimeAsync(5000);
    await starting;
    await attemptStart(runtime);

    expect(factory).toHaveBeenCalledTimes(2);

    runtime.stopOwnerScoped();
    const stopping = runtime.stop();
    await vi.advanceTimersByTimeAsync(5000);
    await stopping;
  });

  it('leaves a server without oauth to its own reconnect timer', async () => {
    vi.useFakeTimers();
    const { connector } = connectorOf(connection('grants-1'));
    const { factory, disconnects } = recordingFactory();

    const runtime = new McpRuntimeService(
      {
        docs: { url: RESOURCE, oauth: {} },
        plain: { url: 'https://plain.example.test/mcp' },
      },
      {
        clientFactory: factory,
        oauth: connector,
        ownerScoped: 'oauth',
        random: () => 0.5,
      },
    );

    await runtime.start();

    const plainIndex = factory.mock.calls.findIndex(
      ([config]) => config.serverId === 'plain',
    );

    disconnects[plainIndex]?.();
    await attemptStart(runtime);

    expect(factory).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(1000);
    expect(factory).toHaveBeenCalledTimes(3);

    await runtime.stop();
  });

  it('records the action of a server in auth for its login card', async () => {
    const login = {
      issuer: 'https://auth.example',
      action: 'confirm' as const,
    };

    const { connector } = connectorOf({
      kind: 'auth',
      resource: RESOURCE,
      fingerprint: 'grants-1',
      login,
    });

    const runtime = ownerRuntime(connector, recordingFactory().factory);

    await runtime.start();

    expect(runtime.snapshotLogins()).toEqual([
      { serverId: 'docs', resource: RESOURCE, login },
    ]);

    await runtime.stop();
  });

  it('records the action that a lost access names', async () => {
    const login = {
      issuer: 'https://auth.example',
      action: 'connect' as const,
    };

    const opening = connection('grants-1');

    const lost = { ...opening, lostAccess: () => true, lostLogin: () => login };
    const { connector } = connectorOf(lost);
    const { factory, disconnects } = recordingFactory();
    const runtime = ownerRuntime(connector, factory);

    await runtime.start();
    expect(runtime.snapshotLogins()).toEqual([]);
    disconnects[0]?.();

    expect(runtime.snapshotLogins()).toEqual([
      { serverId: 'docs', resource: RESOURCE, login },
    ]);

    await runtime.stop();
  });

  it('A server whose grant is gone enters auth at an attempt start', async () => {
    const access = { lost: false };
    const opening = connection('grants-1');

    const { connector, open } = connectorOf({
      ...opening,
      lostAccess: () => access.lost,
      checkAccess: () => {
        access.lost = true;

        // A disconnected binding rejects as well as recording the loss.
        return Promise.reject(new Error('not available'));
      },
    });

    const runtime = ownerRuntime(connector, recordingFactory().factory);

    await runtime.start();
    expect(stateOf(runtime)).toMatchObject({ state: 'available' });

    await attemptStart(runtime);

    expect(stateOf(runtime)).toMatchObject({
      state: 'unavailable',
      reason: 'auth',
    });
    expect(open).toHaveBeenCalledTimes(1);

    await runtime.stop();
  });

  it('A failed access check leaves a ready server as it is', async () => {
    const opening = {
      ...connection('grants-1'),
      checkAccess: () => Promise.reject(new Error('store down')),
    };

    const { connector } = connectorOf(opening);
    const runtime = ownerRuntime(connector, recordingFactory().factory);

    await runtime.start();
    await attemptStart(runtime);

    expect(stateOf(runtime)).toMatchObject({ state: 'available' });

    await runtime.stop();
  });

  it('keeps the timers of a runtime that is not owner-scoped', async () => {
    vi.useFakeTimers();
    const { connector, open } = connectorOf(connection('grants-1'));
    const { factory, disconnects } = recordingFactory();

    const runtime = new McpRuntimeService(
      { docs: { url: RESOURCE, oauth: {} } },
      { clientFactory: factory, oauth: connector, random: () => 0 },
    );

    await runtime.start();
    disconnects[0]?.();
    await vi.advanceTimersByTimeAsync(1000);

    expect(open).toHaveBeenCalledTimes(2);

    await runtime.stop();
  });
});

describe('a runtime whose every server is owner-scoped', () => {
  it('A header server reconnects and refreshes only at an attempt start', async () => {
    vi.useFakeTimers();
    const { factory, disconnects, clients } = recordingFactory();
    const { connector } = connectorOf(connection('grants-1'));

    const runtime = new McpRuntimeService(
      { docs: { url: RESOURCE, protectedValues: ['header-value'] } },
      { clientFactory: factory, oauth: connector, ownerScoped: 'every' },
    );

    await runtime.start();
    await vi.advanceTimersByTimeAsync(5 * HOUR_MS);

    expect(clients[0]?.discover).toHaveBeenCalledTimes(1);

    disconnects[0]?.();
    await vi.advanceTimersByTimeAsync(10 * HOUR_MS);

    expect(factory).toHaveBeenCalledTimes(1);
    expect(stateOf(runtime)).toMatchObject({ state: 'unavailable' });

    await attemptStart(runtime);
    await vi.advanceTimersByTimeAsync(0);

    expect(factory).toHaveBeenCalledTimes(2);
    expect(stateOf(runtime)).toMatchObject({ state: 'available' });

    await runtime.stop();
  });
});
