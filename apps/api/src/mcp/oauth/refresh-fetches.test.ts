import { Response, type fetch as undiciFetch } from 'undici';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { McpRefreshFetches } from './refresh-fetches';

const SERVER = {
  kind: 'operator' as const,
  serverUrl: 'https://mcp.example/mcp',
  authorizationServer: 'https://auth.example',
};

const WORKSPACE = { kind: 'workspace' as const };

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

/** A fresh transport per test, so no test counts another's calls. */
const answering = () =>
  vi.fn<typeof undiciFetch>(() => Promise.resolve(new Response('{}')));

describe('McpRefreshFetches', () => {
  it('admits a Workspace source with no exemption: a private address is refused', async () => {
    const transport = answering();
    const fetches = fetchesOver('10.0.0.5', transport);

    await expect(fetches.fetchFor(WORKSPACE)(TOKEN_URL)).rejects.toMatchObject({
      code: 'address_refused',
    });
    expect(transport).not.toHaveBeenCalled();
  });

  it('exempts the hosts of the operator entry it serves, and no other', async () => {
    const transport = answering();
    const fetches = fetchesOver('10.0.0.5', transport);

    await expect(fetches.fetchFor(SERVER)(TOKEN_URL)).resolves.toBeInstanceOf(
      Response,
    );
    await expect(
      fetches.fetchFor(SERVER)('https://other.example/token'),
    ).rejects.toMatchObject({ code: 'address_refused' });
  });

  it("never admits one entry's request with another entry's exemption, whatever the order", async () => {
    const transport = answering();
    const fetches = fetchesOver('10.0.0.5', transport);

    const discovering = {
      kind: 'operator' as const,
      serverUrl: SERVER.serverUrl,
    };

    await expect(fetches.fetchFor(SERVER)(TOKEN_URL)).resolves.toBeInstanceOf(
      Response,
    );
    await expect(
      fetches.fetchFor(discovering)(TOKEN_URL),
    ).rejects.toMatchObject({ code: 'address_refused' });
    await expect(fetches.fetchFor(SERVER)(TOKEN_URL)).resolves.toBeInstanceOf(
      Response,
    );
    expect(transport).toHaveBeenCalledTimes(2);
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
    const request = fetches.fetchFor(WORKSPACE)(TOKEN_URL);
    const settled = vi.fn();
    request.catch(settled);

    await vi.advanceTimersByTimeAsync(44_999);
    expect(settled).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    await expect(request).rejects.toThrow('aborted');
  });

  it('reuses one fetch for each source', () => {
    const fetches = fetchesOver('93.184.216.34', answering());

    expect(fetches.fetchFor({ ...SERVER })).toBe(fetches.fetchFor(SERVER));
    expect(fetches.fetchFor(WORKSPACE)).toBe(fetches.fetchFor(WORKSPACE));
    expect(fetches.fetchFor(WORKSPACE)).not.toBe(fetches.fetchFor(SERVER));
    expect(
      fetches.fetchFor({ kind: 'operator', serverUrl: SERVER.serverUrl }),
    ).not.toBe(fetches.fetchFor(SERVER));
  });

  it('keeps a refresh in flight when another entry asks for its fetch', async () => {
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
    const request = fetches.fetchFor(SERVER)(TOKEN_URL);
    request.catch(() => undefined);

    await vi.waitFor(() => expect(transport).toHaveBeenCalled());

    fetches.fetchFor({ ...SERVER, serverUrl: 'https://mcp.example/mcp/v2' });

    expect(aborted).not.toHaveBeenCalled();

    fetches.dispose();
    await expect(request).rejects.toThrow('aborted');
  });

  it('creates no fetch once disposed', () => {
    const transport = answering();
    const fetches = fetchesOver('93.184.216.34', transport);
    fetches.fetchFor(SERVER);

    fetches.dispose();

    expect(() => fetches.fetchFor(SERVER)).toThrow(
      'The refresh fetches are disposed.',
    );
    expect(() => fetches.fetchFor(WORKSPACE)).toThrow(
      'The refresh fetches are disposed.',
    );
    expect(transport).not.toHaveBeenCalled();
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
    const request = fetches.fetchFor(WORKSPACE)(TOKEN_URL);

    await vi.waitFor(() => expect(transport).toHaveBeenCalled());
    fetches.dispose();

    await expect(request).rejects.toThrow('aborted');
  });
});
