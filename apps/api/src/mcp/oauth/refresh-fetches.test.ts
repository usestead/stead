import { Response, type fetch as undiciFetch } from 'undici';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { McpRefreshFetches } from './refresh-fetches';

const KEY = {
  resource: 'https://mcp.example/mcp',
  issuer: 'https://auth.example',
};

const SERVER = {
  kind: 'operator' as const,
  serverUrl: 'https://mcp.example/mcp',
  authorizationServer: 'https://auth.example',
};

const TOKEN_URL = 'https://auth.example/token';

afterEach(() => {
  vi.useRealTimers();
});

function fetchesOver(address: string, transport: typeof undiciFetch) {
  return new McpRefreshFetches({
    privateHosts: [],
    resolve: () => Promise.resolve([{ address, family: 4 }]),
    deadlineMs: 45_000,
    fetch: transport,
  });
}

const ok = vi.fn<typeof undiciFetch>(() => Promise.resolve(new Response('{}')));

describe('McpRefreshFetches', () => {
  it('admits a grant that no entry registered as a Workspace URL: a private address is refused', async () => {
    const transport = vi.fn(ok);
    const fetches = fetchesOver('10.0.0.5', transport);

    await expect(fetches.fetchFor(KEY)(TOKEN_URL)).rejects.toMatchObject({
      code: 'address_refused',
    });
    expect(transport).not.toHaveBeenCalled();
  });

  it('exempts the hosts of the registered operator entry, and no other', async () => {
    const transport = vi.fn(ok);
    const fetches = fetchesOver('10.0.0.5', transport);
    fetches.register(KEY, SERVER);

    await expect(fetches.fetchFor(KEY)(TOKEN_URL)).resolves.toBeInstanceOf(
      Response,
    );
    await expect(
      fetches.fetchFor(KEY)('https://other.example/token'),
    ).rejects.toMatchObject({ code: 'address_refused' });
  });

  it('bounds one request by the refresh deadline of 45 seconds, not 15', async () => {
    vi.useFakeTimers();

    const transport = vi.fn<typeof undiciFetch>(
      (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () =>
            reject(new Error('aborted')),
          );
        }),
    );

    const fetches = fetchesOver('93.184.216.34', transport);
    const request = fetches.fetchFor(KEY)(TOKEN_URL);
    const settled = vi.fn();
    request.catch(settled);

    await vi.advanceTimersByTimeAsync(44_999);
    expect(settled).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    await expect(request).rejects.toThrow('aborted');
  });

  it('reuses one fetch for a key and replaces it when the entry changes', () => {
    const fetches = fetchesOver('93.184.216.34', ok);

    expect(fetches.fetchFor(KEY)).toBe(
      fetches.fetchFor({ ...KEY, issuer: 'https://AUTH.example:443/' }),
    );

    const first = fetches.fetchFor(KEY);
    fetches.register(KEY, SERVER);
    fetches.register(KEY, SERVER);
    const second = fetches.fetchFor(KEY);

    expect(second).not.toBe(first);

    fetches.register(KEY, { kind: 'operator', serverUrl: SERVER.serverUrl });
    expect(fetches.fetchFor(KEY)).not.toBe(second);
  });

  it('keeps a refresh in flight when another entry of the same grant registers', async () => {
    const aborted = vi.fn();

    const transport = vi.fn<typeof undiciFetch>(
      (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            aborted();
            reject(new Error('aborted'));
          });
        }),
    );

    const fetches = fetchesOver('93.184.216.34', transport);
    fetches.register(KEY, SERVER);

    const request = fetches.fetchFor(KEY)(TOKEN_URL);
    request.catch(() => undefined);

    await vi.waitFor(() => expect(transport).toHaveBeenCalled());

    // A second entry names the same resource and issuer under another URL.
    fetches.register(KEY, {
      ...SERVER,
      serverUrl: 'https://mcp.example/mcp/v2',
    });

    expect(aborted).not.toHaveBeenCalled();

    fetches.dispose();
    await expect(request).rejects.toThrow('aborted');
  });

  it('aborts what is in flight when disposed', async () => {
    const transport = vi.fn<typeof undiciFetch>(
      (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () =>
            reject(new Error('aborted')),
          );
        }),
    );

    const fetches = fetchesOver('93.184.216.34', transport);
    const request = fetches.fetchFor(KEY)(TOKEN_URL);

    await vi.waitFor(() => expect(transport).toHaveBeenCalled());
    fetches.dispose();

    await expect(request).rejects.toThrow('aborted');
  });
});
