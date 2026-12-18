import { createServer } from 'node:http';

import { isRecord, isString } from '@workspace/runtime-safety';
import { Agent, fetch as undiciFetch, Response, type Dispatcher } from 'undici';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { McpPrivateHost } from '../../instance-config/stead-config';
import type { ResolvedAddress } from '../../web/egress';
import {
  admitMcpAddresses,
  agentOptionsFor,
  createMcpFetch,
  McpNotSentError,
  OAUTH_REQUEST_DEADLINE_MS,
  type McpFetch,
  type McpFetchMode,
  McpEgressError,
  type McpEgressSource,
} from './mcp-fetch';

const PUBLIC = '93.184.216.34';
const WORKSPACE: McpEgressSource = { kind: 'workspace' };

/** A fake resolver: each host name answers the addresses written for it. */
function setup(
  answers: Readonly<Record<string, ReadonlyArray<string>>>,
  options: {
    mode?: McpFetchMode;
    source?: McpEgressSource;
    privateHosts?: ReadonlyArray<McpPrivateHost>;
  } = {},
) {
  const resolve = vi.fn((hostname: string) =>
    Promise.resolve(
      (answers[hostname] ?? []).map((address) => ({
        address,
        family: address.includes(':') ? (6 as const) : (4 as const),
      })),
    ),
  );

  const send = vi.fn<typeof undiciFetch>(() =>
    Promise.resolve(new Response('ok')),
  );

  const guarded = createMcpFetch({
    mode: options.mode ?? { kind: 'connection' },
    source: options.source ?? WORKSPACE,
    privateHosts: options.privateHosts ?? [],
    resolve,
    fetch: send,
  });

  /** The init of the nth request that reached the network. */
  const initOf = (call: number) => send.mock.calls[call]?.[1];

  return { ...guarded, resolve, send, initOf };
}

async function failureCode(
  run: Promise<Response>,
): Promise<string | undefined> {
  try {
    await run;
  } catch (error) {
    expect(error).toBeInstanceOf(McpEgressError);

    return error instanceof McpEgressError ? error.code : undefined;
  }

  return undefined;
}

describe('Every range of the fixed set is refused through the fetch', () => {
  it.each([
    ['0.0.0.0/8', '0.1.2.3'],
    ['10.0.0.0/8', '10.255.255.254'],
    ['100.64.0.0/10', '100.64.0.1'],
    ['127.0.0.0/8', '127.0.0.1'],
    ['169.254.0.0/16', '169.254.1.1'],
    ['172.16.0.0/12', '172.16.0.1'],
    ['192.0.0.0/24', '192.0.0.8'],
    ['192.0.2.0/24', '192.0.2.1'],
    ['192.88.99.0/24', '192.88.99.1'],
    ['192.168.0.0/16', '192.168.1.1'],
    ['198.18.0.0/15', '198.19.0.1'],
    ['198.51.100.0/24', '198.51.100.1'],
    ['203.0.113.0/24', '203.0.113.1'],
    ['224.0.0.0/4', '224.0.0.1'],
    ['240.0.0.0/4', '255.255.255.254'],
    ['::1/128', '::1'],
    ['fc00::/7', 'fd12::1'],
    ['fe80::/10', 'fe80::1'],
    ['fec0::/10', 'fec0::1'],
    ['ff00::/8', 'ff02::1'],
    ['2001:db8::/32', '2001:db8::1'],
  ])('%s: a host that resolves to %s', async (_range, address) => {
    const mcp = setup({ 'mcp.example': [address] });

    expect(await failureCode(mcp.fetch('https://mcp.example/mcp'))).toBe(
      'address_refused',
    );
    expect(mcp.send).not.toHaveBeenCalled();
  });
});

describe('Admission refuses a fixed set of addresses', () => {
  it.each([
    ['A mapped loopback is refused', '::ffff:127.0.0.1'],
    ['A NAT64 address embeds a private address', '64:ff9b::a00:1'],
    ['A 6to4 address embeds loopback', '2002:7f00:1::1'],
    ['Reserved ranges are refused (benchmarking)', '198.18.0.1'],
    ['Reserved ranges are refused (class E)', '240.0.0.1'],
    ['Reserved ranges are refused (Teredo)', '2001::1'],
    ['Reserved ranges are refused (site-local)', 'fec0::1'],
    ['Reserved ranges are refused (6to4 relay)', '192.88.99.1'],
    ['A cloud metadata address is refused', '168.63.129.16'],
    ['Loopback', '127.0.0.1'],
    ['Private', '10.0.0.1'],
    ['Link-local metadata', '169.254.169.254'],
    ['Unspecified', '0.0.0.0'],
  ])('%s: a host that resolves to %s', async (_name, address) => {
    const mcp = setup({ 'mcp.example': [address] });

    expect(await failureCode(mcp.fetch('https://mcp.example/mcp'))).toBe(
      'address_refused',
    );
    expect(mcp.send).not.toHaveBeenCalled();
  });

  it('admits a NAT64 address that embeds a public address', async () => {
    const mcp = setup({ 'mcp.example': ['64:ff9b::808:808'] });

    await mcp.fetch('https://mcp.example/mcp');

    expect(mcp.send).toHaveBeenCalledOnce();
  });

  it('refuses the metadata host name before any lookup', async () => {
    const mcp = setup({ 'metadata.google.internal': [PUBLIC] });

    expect(
      await failureCode(mcp.fetch('https://metadata.google.internal./')),
    ).toBe('address_refused');
    expect(mcp.resolve).not.toHaveBeenCalled();
    expect(mcp.send).not.toHaveBeenCalled();
  });

  it.each([
    'https://127.0.0.1/mcp',
    'https://2130706433/mcp',
    'https://0x7f.1/mcp',
    'https://[::1]/mcp',
    'https://[::ffff:127.0.0.1]/mcp',
    'https://[::ffff:7f00:1]/mcp',
    'https://[64:ff9b::a00:1]/mcp',
  ])('judges the literal host of %s without a lookup', async (url) => {
    const mcp = setup({});

    expect(await failureCode(mcp.fetch(url))).toBe('address_refused');
    expect(mcp.resolve).not.toHaveBeenCalled();
    expect(mcp.send).not.toHaveBeenCalled();
  });

  it('refuses a host that resolves to nothing as unresolved', async () => {
    const mcp = setup({});

    expect(await failureCode(mcp.fetch('https://gone.example/'))).toBe(
      'unresolved',
    );
  });

  it('judges every address of a mixed answer and pins only the admitted ones', () => {
    const answer: Array<ResolvedAddress> = [
      { address: '10.0.0.1', family: 4 },
      { address: PUBLIC, family: 4 },
      { address: '::1', family: 6 },
    ];

    expect(
      admitMcpAddresses(new URL('https://mcp.example/'), answer, {
        source: WORKSPACE,
        privateHosts: [],
      }),
    ).toStrictEqual([{ address: PUBLIC, family: 4 }]);
  });

  it('pins the socket to the admitted address of the request host only', async () => {
    const server = createServer((_request, response) => response.end('pinned'));
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const address = server.address();

    if (address === null || isString(address)) {
      throw new TypeError('The test server did not start listening.');
    }

    const { port } = address;

    try {
      const mcp = setup(
        // The metadata address is refused for a listed host; loopback is not.
        { 'pinned.lan': ['169.254.169.254', '127.0.0.1'] },
        { privateHosts: [{ host: 'pinned.lan' }] },
      );

      await mcp.fetch('https://pinned.lan/mcp');

      const dispatcher = mcp.initOf(0)?.dispatcher;
      expect(dispatcher).toBeInstanceOf(Agent);

      const pinned = await undiciFetch(`http://pinned.lan:${port}/`, {
        dispatcher,
      });

      expect(await pinned.text()).toBe('pinned');

      await expect(
        undiciFetch(`http://other.lan:${port}/`, { dispatcher }),
      ).rejects.toThrow(/fetch failed/u);
      mcp.dispose();

      // 0.0.0.0 reaches this loopback server, so a pin that kept the refused
      // address would connect; the admitted ::1 has no listener.
      const refusedFirst = setup(
        { 'pinned.lan': ['0.0.0.0', '::1'] },
        { privateHosts: [{ host: 'pinned.lan' }] },
      );

      await refusedFirst.fetch('https://pinned.lan/mcp');

      await expect(
        undiciFetch(`http://pinned.lan:${port}/`, {
          dispatcher: refusedFirst.initOf(0)?.dispatcher,
        }),
      ).rejects.toThrow(/fetch failed/u);
      refusedFirst.dispose();
    } finally {
      server.close();
    }
  });
});

describe('Every OAuth URL uses https', () => {
  it('refuses an http URL before any lookup', async () => {
    const mcp = setup({ 'mcp.example': [PUBLIC] });

    expect(await failureCode(mcp.fetch('http://mcp.example/mcp'))).toBe(
      'insecure_url',
    );
    expect(mcp.resolve).not.toHaveBeenCalled();
    expect(mcp.send).not.toHaveBeenCalled();
  });

  it('A listed host still needs https', async () => {
    const mcp = setup(
      { 'mcp.lan': ['10.0.0.5'] },
      { privateHosts: [{ host: 'mcp.lan' }] },
    );

    expect(await failureCode(mcp.fetch('http://mcp.lan/mcp'))).toBe(
      'insecure_url',
    );
    expect(mcp.send).not.toHaveBeenCalled();

    await mcp.fetch('https://mcp.lan/mcp');
    expect(mcp.send).toHaveBeenCalledOnce();
  });
});

describe('The operator can list hosts that admission accepts', () => {
  it('A listed private host works', async () => {
    const mcp = setup({}, { privateHosts: [{ host: '10.0.0.5', port: 8443 }] });

    await mcp.fetch('https://10.0.0.5:8443/mcp');

    expect(mcp.send).toHaveBeenCalledOnce();
  });

  it.each([
    ['An unlisted private host is refused', 'https://10.0.0.6/mcp'],
    ['A listed host on another port', 'https://10.0.0.5:9443/mcp'],
    ['A listed host on the default port', 'https://10.0.0.5/mcp'],
  ])('%s', async (_name, url) => {
    const mcp = setup({}, { privateHosts: [{ host: '10.0.0.5', port: 8443 }] });

    expect(await failureCode(mcp.fetch(url))).toBe('address_refused');
    expect(mcp.send).not.toHaveBeenCalled();
  });

  it('matches an entry without a port on every port', async () => {
    const mcp = setup({}, { privateHosts: [{ host: '10.0.0.5' }] });

    await mcp.fetch('https://10.0.0.5:9443/mcp');
    await mcp.fetch('https://10.0.0.5/mcp');

    expect(mcp.send).toHaveBeenCalledTimes(2);
  });

  it('matches an explicit 443 against the default port', async () => {
    const mcp = setup(
      { 'mcp.lan': ['10.0.0.5'] },
      { privateHosts: [{ host: 'mcp.lan', port: 443 }] },
    );

    await mcp.fetch('https://mcp.lan/mcp');

    expect(mcp.send).toHaveBeenCalledOnce();
  });

  it('matches a listed IPv6 literal', async () => {
    const mcp = setup({}, { privateHosts: [{ host: 'fd00::5' }] });

    await mcp.fetch('https://[fd00::5]/mcp');

    expect(mcp.send).toHaveBeenCalledOnce();
  });

  it('does not let an unlisted name that resolves to a listed address through', async () => {
    const mcp = setup(
      { 'other.lan': ['10.0.0.5'] },
      { privateHosts: [{ host: '10.0.0.5' }] },
    );

    expect(await failureCode(mcp.fetch('https://other.lan/mcp'))).toBe(
      'address_refused',
    );
  });

  it.each(['169.254.169.254', '168.63.129.16', '0.0.0.0', '::'])(
    'A metadata address stays refused: a listed host that resolves to %s',
    async (address) => {
      const mcp = setup(
        { 'mcp.lan': [address] },
        { privateHosts: [{ host: 'mcp.lan' }] },
      );

      expect(await failureCode(mcp.fetch('https://mcp.lan/mcp'))).toBe(
        'address_refused',
      );
    },
  );

  it.each(['169.254.169.254', '[::ffff:169.254.169.254]', '[fd00:ec2::254]'])(
    'A metadata address stays refused: the operator lists %s',
    async (literal) => {
      const host = literal.replaceAll(/^\[|\]$/gu, '');
      const mcp = setup({}, { privateHosts: [{ host }] });

      expect(await failureCode(mcp.fetch(`https://${literal}/mcp`))).toBe(
        'address_refused',
      );
    },
  );

  it('gives a Workspace source no operator host even if it names one', async () => {
    const claimed = {
      kind: 'workspace' as const,
      serverUrl: 'https://10.0.0.6/mcp',
    };

    const mcp = setup({}, { source: claimed });

    expect(await failureCode(mcp.fetch('https://10.0.0.6/mcp'))).toBe(
      'address_refused',
    );
  });
});

describe('Admission depends on the source of the URL', () => {
  const operator: McpEgressSource = {
    kind: 'operator',
    serverUrl: 'https://mcp.lan/mcp',
    authorizationServer: 'https://keycloak.lan/realms/x',
  };

  const answers = {
    'mcp.lan': ['10.0.0.5'],
    'keycloak.lan': ['10.0.0.6'],
    'other.lan': ['10.0.0.7'],
  };

  it.each([
    ['A Workspace entry', WORKSPACE, 'https://mcp.lan/mcp'],
    ['An owner declaration', { kind: 'owner' } as const, 'https://mcp.lan/mcp'],
    [
      'An operator server, another private host',
      operator,
      'https://other.lan/token',
    ],
    [
      'An operator server, another port',
      operator,
      'https://mcp.lan:8443/token',
    ],
  ])('%s gets the fixed set', async (_name, source, url) => {
    const mcp = setup(answers, { source });

    expect(await failureCode(mcp.fetch(url))).toBe('address_refused');
    expect(mcp.send).not.toHaveBeenCalled();
  });

  it('An operator server on a private network keeps its allowance', async () => {
    const mcp = setup(answers, { source: operator });

    await mcp.fetch('https://mcp.lan/mcp');

    expect(mcp.send).toHaveBeenCalledOnce();
  });

  it('A private authorization server that the operator named works', async () => {
    const mcp = setup(answers, { source: operator });

    await mcp.fetch('https://keycloak.lan/realms/x/token');

    expect(mcp.send).toHaveBeenCalledOnce();
  });

  it('A metadata address is refused for an operator server', async () => {
    const mcp = setup({ 'mcp.lan': ['169.254.169.254'] }, { source: operator });

    expect(await failureCode(mcp.fetch('https://mcp.lan/mcp'))).toBe(
      'address_refused',
    );
  });

  it('An operator server without a named authorization server has no second host', async () => {
    const mcp = setup(answers, {
      source: { kind: 'operator', serverUrl: 'https://mcp.lan/mcp' },
    });

    expect(await failureCode(mcp.fetch('https://keycloak.lan/token'))).toBe(
      'address_refused',
    );
  });

  it('An operator source also honors the operator list', async () => {
    const mcp = setup(answers, {
      source: operator,
      privateHosts: [{ host: 'other.lan' }],
    });

    await mcp.fetch('https://other.lan/token');

    expect(mcp.send).toHaveBeenCalledOnce();
  });
});

describe('The operator server exemption compares host and port', () => {
  const private10: Array<ResolvedAddress> = [
    { address: '10.0.0.5', family: 4 },
  ];

  const admitted = (url: string, serverUrl: string) =>
    admitMcpAddresses(new URL(url), private10, {
      source: { kind: 'operator', serverUrl },
      privateHosts: [],
    }).length;

  it('treats an explicit default port and an implicit one as the same port', () => {
    expect(admitted('http://mcp.lan:80/', 'http://mcp.lan/mcp')).toBe(1);
    expect(admitted('http://mcp.lan:443/', 'https://mcp.lan/mcp')).toBe(1);
  });

  it('refuses the other scheme when its default port differs', () => {
    expect(admitted('https://mcp.lan/', 'http://mcp.lan/mcp')).toBe(0);
    expect(admitted('http://mcp.lan/', 'https://mcp.lan/mcp')).toBe(0);
  });
});

describe('The judged URL is the dispatched URL', () => {
  /** A resolver whose answer waits until the test releases it. */
  function gatedSetup() {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((done) => (release = done));

    const send = vi.fn<typeof undiciFetch>(() =>
      Promise.resolve(new Response('ok')),
    );

    const mcp = createMcpFetch({
      mode: { kind: 'connection' },
      source: WORKSPACE,
      privateHosts: [],
      resolve: async () => {
        await gate;

        return [{ address: PUBLIC, family: 4 as const }];
      },
      fetch: send,
    });

    return { mcp, send, release };
  }

  it('dispatches the admitted URL after the caller mutates its URL during the lookup', async () => {
    const { mcp, send, release } = gatedSetup();
    const url = new URL('https://mcp.example/mcp');
    const pending = mcp.fetch(url);

    url.hostname = 'evil.example';
    url.port = '8443';
    release();
    await pending;

    expect(send.mock.calls[0]?.[0]).toBe('https://mcp.example/mcp');
  });

  it('never dispatches a request that was still in admission at dispose', async () => {
    const { mcp, send, release } = gatedSetup();
    const pending = mcp.fetch('https://mcp.example/mcp');

    mcp.dispose();
    release();

    expect(await causeOf(pending)).toMatchObject({ name: 'AbortError' });

    expect(send).not.toHaveBeenCalled();
  });

  it('never dispatches when dispose runs as the lookup answers', async () => {
    const send = vi.fn<typeof undiciFetch>(() =>
      Promise.resolve(new Response('ok')),
    );

    const mcp: McpFetch = createMcpFetch({
      mode: { kind: 'connection' },
      source: WORKSPACE,
      privateHosts: [],
      resolve: () => {
        const answer = Promise.resolve([
          { address: PUBLIC, family: 4 as const },
        ]);

        // Lands after the answer settles and before admission continues.
        let hop: Promise<unknown> = answer;

        for (let step = 0; step < 6; step += 1) {
          hop = hop.then(() => undefined);
        }

        void hop.then(() => mcp.dispose());

        return answer;
      },
      fetch: send,
    });

    expect(await causeOf(mcp.fetch('https://mcp.example/mcp'))).toMatchObject({
      name: 'AbortError',
    });
    expect(send).not.toHaveBeenCalled();
  });

  it('refuses a request made after dispose', async () => {
    const { mcp, send, release } = gatedSetup();

    mcp.dispose();
    release();

    expect(await causeOf(mcp.fetch('https://mcp.example/mcp'))).toMatchObject({
      name: 'AbortError',
    });
    expect(send).not.toHaveBeenCalled();
  });
});

describe('The request goes out as the caller wrote it', () => {
  it('keeps the method, headers, body, and signal, and overrides redirect', async () => {
    const mcp = setup({ 'mcp.example': [PUBLIC] });
    const caller = new AbortController();
    const signal = caller.signal;

    await mcp.fetch('https://mcp.example/mcp', {
      method: 'DELETE',
      headers: { 'Mcp-Session-Id': 's1', 'Last-Event-ID': '7' },
      body: 'b',
      signal,
      redirect: 'follow',
    });

    const init = mcp.initOf(0);

    expect(init).toMatchObject({
      method: 'DELETE',
      headers: { 'Mcp-Session-Id': 's1', 'Last-Event-ID': '7' },
      body: 'b',
      redirect: 'manual',
    });
    expect(init?.dispatcher).toBeInstanceOf(Agent);
    expect(init?.signal?.aborted).toBe(false);
    caller.abort();
    expect(init?.signal?.aborted).toBe(true);
  });

  it('accepts a URL object', async () => {
    const mcp = setup({ 'mcp.example': [PUBLIC] });

    await mcp.fetch(new URL('https://mcp.example/a'));

    expect(mcp.send).toHaveBeenCalledOnce();
  });

  it('resolves once per request and again for the next request', async () => {
    const mcp = setup({ 'mcp.example': [PUBLIC] });

    await mcp.fetch('https://mcp.example/a');
    expect(mcp.resolve).toHaveBeenCalledTimes(1);

    await mcp.fetch('https://mcp.example/b');
    expect(mcp.resolve).toHaveBeenCalledTimes(2);
  });

  it('shares one pinned agent per answer and uses another for a new answer', async () => {
    const answers = { 'mcp.example': [PUBLIC] };
    const mcp = setup(answers);

    await mcp.fetch('https://mcp.example/a');
    await mcp.fetch('https://mcp.example/b');
    answers['mcp.example'] = ['93.184.216.35'];
    await mcp.fetch('https://mcp.example/c');

    const [a, b, c] = [0, 1, 2].map((call) => mcp.initOf(call)?.dispatcher);

    expect(a).toBe(b);
    expect(c).not.toBe(a);
  });

  it('stops before the lookup when the signal is already aborted', async () => {
    const mcp = setup({ 'mcp.example': [PUBLIC] });
    const controller = new AbortController();
    controller.abort();

    expect(
      await causeOf(
        mcp.fetch('https://mcp.example/', { signal: controller.signal }),
      ),
    ).toMatchObject({ name: 'AbortError' });
    expect(mcp.resolve).not.toHaveBeenCalled();
  });
});

describe('A redirect is judged', () => {
  it('returns a 3xx answer and judges the next request on its own', async () => {
    const mcp = setup({
      'mcp.example': [PUBLIC],
      'internal.lan': ['10.0.0.9'],
    });

    mcp.send.mockResolvedValueOnce(
      new Response(null, {
        status: 302,
        headers: { location: 'https://internal.lan/secret' },
      }),
    );

    const redirect = await mcp.fetch('https://mcp.example/mcp');
    const location = redirect.headers.get('location') ?? '';

    expect(redirect.status).toBe(302);
    expect(await failureCode(mcp.fetch(location))).toBe('address_refused');
    expect(mcp.send).toHaveBeenCalledOnce();
  });
});

describe('Each mode has its own deadlines', () => {
  afterEach(() => vi.useRealTimers());

  const lookup = () => undefined;

  it('bounds an OAuth request by headers and as a whole', () => {
    expect(agentOptionsFor({ kind: 'oauth-request' }, lookup)).toMatchObject({
      headersTimeout: 10_000,
      bodyTimeout: OAUTH_REQUEST_DEADLINE_MS,
    });
  });

  it('leaves a connection no header timeout and no idle body timeout', () => {
    const options = agentOptionsFor({ kind: 'connection' }, lookup);

    expect(options.bodyTimeout).toBe(0);
    expect(options).not.toHaveProperty('headersTimeout');
  });

  it('aborts an OAuth request at its whole-request deadline', async () => {
    vi.useFakeTimers();

    const mcp = setup(
      { 'mcp.example': [PUBLIC] },
      { mode: { kind: 'oauth-request' } },
    );

    await mcp.fetch('https://mcp.example/token');
    const signal = mcp.initOf(0)?.signal;

    expect(signal?.aborted).toBe(false);
    vi.advanceTimersByTime(OAUTH_REQUEST_DEADLINE_MS - 1);
    expect(signal?.aborted).toBe(false);
    vi.advanceTimersByTime(1);
    expect(signal?.aborted).toBe(true);
    expect(signal?.reason).toMatchObject({ name: 'TimeoutError' });
  });

  it('keeps the caller signal in an OAuth request deadline', async () => {
    const mcp = setup(
      { 'mcp.example': [PUBLIC] },
      { mode: { kind: 'oauth-request' } },
    );

    const caller = new AbortController();

    await mcp.fetch('https://mcp.example/token', { signal: caller.signal });
    const signal = mcp.initOf(0)?.signal;

    expect(signal?.aborted).toBe(false);
    caller.abort();
    expect(signal?.aborted).toBe(true);
  });

  it('passes a connection the caller signal and no deadline', async () => {
    vi.useFakeTimers();

    try {
      const mcp = setup({ 'mcp.example': [PUBLIC] });
      const caller = new AbortController();

      await mcp.fetch('https://mcp.example/mcp', { signal: caller.signal });
      vi.advanceTimersByTime(OAUTH_REQUEST_DEADLINE_MS + 1);

      expect(mcp.initOf(0)?.signal?.aborted).toBe(false);
      caller.abort();
      expect(mcp.initOf(0)?.signal?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('http for an owner connection with oauth off', () => {
  const allowed: McpFetchMode = {
    kind: 'connection',
    allowHttpForListedHost: true,
  };

  it('admits http on a listed host', async () => {
    const mcp = setup(
      { 'mcp.lan': ['10.0.0.5'] },
      { mode: allowed, privateHosts: [{ host: 'mcp.lan' }] },
    );

    await mcp.fetch('http://mcp.lan/mcp');

    expect(mcp.send).toHaveBeenCalledOnce();
  });

  it.each([
    ['an unlisted host', allowed, []],
    [
      'a connection without the option',
      { kind: 'connection' },
      [{ host: 'mcp.lan' }],
    ],
    ['an OAuth request', { kind: 'oauth-request' }, [{ host: 'mcp.lan' }]],
  ] as const)('refuses http for %s', async (_name, mode, privateHosts) => {
    const mcp = setup({ 'mcp.lan': ['10.0.0.5'] }, { mode, privateHosts });

    expect(await failureCode(mcp.fetch('http://mcp.lan/mcp'))).toBe(
      'insecure_url',
    );
  });

  it('does not admit http on port 80 for a host listed only on 443', async () => {
    const mcp = setup(
      { 'mcp.lan': ['10.0.0.5'] },
      { mode: allowed, privateHosts: [{ host: 'mcp.lan', port: 443 }] },
    );

    expect(await failureCode(mcp.fetch('http://mcp.lan/mcp'))).toBe(
      'insecure_url',
    );
  });

  it('still refuses a listed host that resolves to a metadata address', async () => {
    const mcp = setup(
      { 'mcp.lan': ['169.254.169.254'] },
      { mode: allowed, privateHosts: [{ host: 'mcp.lan' }] },
    );

    expect(await failureCode(mcp.fetch('http://mcp.lan/mcp'))).toBe(
      'address_refused',
    );
  });
});

const CLOSED_CODE = /^UND_ERR_(CLOSED|DESTROYED)$/u;

/** A closed agent refuses a request; an open one reaches the closed port. */
async function expectClosed(
  dispatcher: Dispatcher | undefined,
  closed: boolean,
): Promise<void> {
  const probe = createServer();
  await new Promise<void>((done) => probe.listen(0, '127.0.0.1', done));
  const address = probe.address();

  if (address === null || isString(address)) {
    throw new TypeError('The probe server did not start listening.');
  }

  await new Promise((done) => probe.close(done));

  let cause: unknown;

  try {
    await undiciFetch(`http://127.0.0.1:${address.port}/`, { dispatcher });
  } catch (error) {
    cause = error instanceof Error ? error.cause : undefined;
  }

  const code = isRecord(cause) ? String(cause.code) : '';

  expect(CLOSED_CODE.test(code)).toBe(closed);
}

describe('The agent pool', () => {
  it('keeps one agent per host name and closes the previous one on a new answer', async () => {
    const answers = { 'mcp.example': [PUBLIC] };
    const mcp = setup(answers);

    await mcp.fetch('https://mcp.example/a');
    answers['mcp.example'] = ['93.184.216.35', '93.184.216.36'];
    await mcp.fetch('https://mcp.example/b');
    answers['mcp.example'] = ['93.184.216.36', '93.184.216.35'];
    await mcp.fetch('https://mcp.example/c');

    const [first, second, third] = [0, 1, 2].map(
      (call) => mcp.initOf(call)?.dispatcher,
    );

    expect(first).not.toBe(second);
    expect(second).toBe(third);
    await expectClosed(first, true);
    await expectClosed(second, false);
  });

  it('keeps an agent for each host name', async () => {
    const mcp = setup({ 'a.example': [PUBLIC], 'b.example': [PUBLIC] });

    await mcp.fetch('https://a.example/');
    await mcp.fetch('https://b.example/');

    expect(mcp.initOf(0)?.dispatcher).not.toBe(mcp.initOf(1)?.dispatcher);
    await expectClosed(mcp.initOf(0)?.dispatcher, false);
  });
});

describe('Disposal reaches a retired agent', () => {
  it('tears down an open stream that outlived a changed answer', async () => {
    const sockets = new Set<import('node:net').Socket>();

    const server = createServer((_request, response) => {
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      response.write(': open\n\n');
    });

    server.on('connection', (socket) => sockets.add(socket));
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const address = server.address();

    if (address === null || isString(address)) {
      throw new TypeError('The test server did not start listening.');
    }

    let answer = ['127.0.0.1'];

    const mcp = createMcpFetch({
      mode: { kind: 'connection', allowHttpForListedHost: true },
      source: WORKSPACE,
      privateHosts: [{ host: 'sse.lan', port: address.port }],
      resolve: () =>
        Promise.resolve(
          answer.map((a) => ({ address: a, family: 4 as const })),
        ),
    });

    try {
      const stream = await mcp.fetch(`http://sse.lan:${address.port}/sse`);
      const reader = stream.body?.getReader();
      await reader?.read();

      // A new answer retires the agent that holds the open stream.
      answer = ['127.0.0.1', '127.0.0.2'];
      await mcp.fetch(`http://sse.lan:${address.port}/other`);

      const ended = reader?.read().then(
        () => 'ended',
        () => 'ended',
      );

      mcp.dispose();

      expect(
        await Promise.race([
          ended,
          new Promise((done) => setTimeout(() => done('open'), 2000)),
        ]),
      ).toBe('ended');
    } finally {
      for (const socket of sockets) socket.destroy();
      server.close();
    }
  });
});

describe('Local-use NAT64 and Teredo stay refused for a listed host', () => {
  it.each([
    '64:ff9b:1::a9fe:a9fe',
    '2001:0:a9fe:a9fe::1',
    '64:ff9b:1::808:808',
  ])('refuses %s', async (address) => {
    const mcp = setup(
      { 'mcp.lan': [address] },
      { privateHosts: [{ host: 'mcp.lan' }] },
    );

    expect(await failureCode(mcp.fetch('https://mcp.lan/mcp'))).toBe(
      'address_refused',
    );
  });
});

describe('The MCP egress mutation seams', () => {
  afterEach(() => vi.useRealTimers());

  it.each([
    ['insecure_url', 'An MCP OAuth request must use https.'],
    ['address_refused', 'Address admission refused the MCP request.'],
    ['unresolved', 'The MCP host could not be resolved.'],
  ] as const)('names the %s failure with a fixed message', (code, message) => {
    const error = new McpEgressError(code);

    expect(error.message).toBe(message);
    expect(error.name).toBe('McpEgressError');
    expect(error.code).toBe(code);
  });

  it.each([{ kind: 'oauth-request' }, { kind: 'connection' }] as const)(
    'keeps HTTP/2 off for a $kind agent',
    (mode) => {
      expect(agentOptionsFor(mode, () => undefined).allowH2).toBe(false);
    },
  );

  it('tells two answers apart whose joined text is the same', async () => {
    const answers = {
      'mcp.example': ['2606:4700::1', '2606:4700::2'],
    };

    const mcp = setup(answers);

    await mcp.fetch('https://mcp.example/a');
    answers['mcp.example'] = ['2606:4700::12', '606:4700::2'];
    await mcp.fetch('https://mcp.example/b');

    expect(mcp.initOf(1)?.dispatcher).not.toBe(mcp.initOf(0)?.dispatcher);
    await expectClosed(mcp.initOf(0)?.dispatcher, true);
  });

  it('closes every agent on dispose', async () => {
    const mcp = setup({ 'a.example': [PUBLIC], 'b.example': [PUBLIC] });

    await mcp.fetch('https://a.example/');
    await mcp.fetch('https://b.example/');
    mcp.dispose();

    await expectClosed(mcp.initOf(0)?.dispatcher, true);
    await expectClosed(mcp.initOf(1)?.dispatcher, true);
  });

  it('refuses a scheme other than https and the allowed http', async () => {
    const mcp = setup(
      { 'mcp.lan': ['10.0.0.5'] },
      {
        mode: { kind: 'connection', allowHttpForListedHost: true },
        privateHosts: [{ host: 'mcp.lan' }],
      },
    );

    expect(await failureCode(mcp.fetch('ftp://mcp.lan/mcp'))).toBe(
      'insecure_url',
    );
    expect(mcp.resolve).not.toHaveBeenCalled();
  });

  it('gives the whole-request deadline a timeout message', async () => {
    vi.useFakeTimers();

    const mcp = setup(
      { 'mcp.example': [PUBLIC] },
      { mode: { kind: 'oauth-request' } },
    );

    await mcp.fetch('https://mcp.example/token');
    vi.advanceTimersByTime(OAUTH_REQUEST_DEADLINE_MS);

    expect(mcp.initOf(0)?.signal?.reason).toMatchObject({
      name: 'TimeoutError',
      message: 'The request timed out.',
    });
  });

  it('rejects with the caller reason when the signal aborts during the lookup', async () => {
    const mcp = createMcpFetch({
      mode: { kind: 'connection' },
      source: WORKSPACE,
      privateHosts: [],
      resolve: () => new Promise(() => undefined),
      fetch: vi.fn<typeof undiciFetch>(),
    });

    const controller = new AbortController();

    const run = mcp.fetch('https://mcp.example/', {
      signal: controller.signal,
    });

    const reason = new Error('caller stopped the request');

    controller.abort(reason);

    expect(await causeOf(run)).toBe(reason);
    await expect(run).rejects.toBeInstanceOf(McpNotSentError);
  });

  it('aborts a request that has no caller signal when disposed', async () => {
    const mcp = setup({ 'mcp.example': [PUBLIC] });

    await mcp.fetch('https://mcp.example/mcp');
    expect(mcp.initOf(0)?.signal?.aborted).toBe(false);
    mcp.dispose();
    expect(mcp.initOf(0)?.signal?.aborted).toBe(true);
  });
});

describe('an abort that lands between admission and dispatch', () => {
  /** Undici rejects at once when the signal is already aborted, and sends nothing. */
  const sendLikeUndici = vi.fn<typeof undiciFetch>((_input, init) =>
    init?.signal?.aborted
      ? Promise.reject(new Error('the signal was already aborted'))
      : Promise.resolve(new Response('ok')),
  );

  // Each count puts the abort at another microtask after the lookup answers, so
  // one of them lands in the gap that the admission check leaves open.
  it.each(Array.from({ length: 14 }, (_unused, hops) => hops))(
    'is never read as a request that was sent (%i microtasks)',
    async (hops) => {
      const controller = new AbortController();
      const reason = new Error('aborted after the check');
      sendLikeUndici.mockClear();

      const mcp = createMcpFetch({
        mode: { kind: 'connection' },
        source: WORKSPACE,
        privateHosts: [],
        resolve: () => {
          let delayed: Promise<void> = Promise.resolve();

          for (let hop = 0; hop < hops; hop += 1) {
            delayed = delayed.then(() => undefined);
          }

          void delayed.then(() => controller.abort(reason));

          return Promise.resolve([{ address: PUBLIC, family: 4 as const }]);
        },
        fetch: sendLikeUndici,
      });

      const outcome = await mcp
        .fetch('https://mcp.example/mcp', { signal: controller.signal })
        .then(
          () => 'sent' as const,
          (error: unknown) => error,
        );

      expect(outcome === 'sent' || outcome instanceof McpNotSentError).toBe(
        true,
      );
    },
  );
});

/** What a request failed with: the cause that a not-sent wrapper carries, else the error itself. */
async function causeOf(request: Promise<unknown>): Promise<Error | undefined> {
  let thrown: unknown;

  try {
    await request;
  } catch (error) {
    thrown = error instanceof McpNotSentError ? error.cause : error;
  }

  return thrown instanceof Error ? thrown : undefined;
}

describe('a signal that several requests share', () => {
  it('marks only the request that never left as not sent, though both fail with one reason', async () => {
    const reason = new Error('the shared signal was aborted');
    const controller = new AbortController();

    const send = vi.fn<typeof undiciFetch>(
      (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(reason));
        }),
    );

    const mcp = createMcpFetch({
      mode: { kind: 'connection' },
      source: { kind: 'workspace' },
      privateHosts: [],
      resolve: () => Promise.resolve([{ address: '93.184.216.34', family: 4 }]),
      fetch: send,
    });

    // The second request leaves, then the shared signal aborts it.
    const sent = mcp.fetch('https://mcp.example/a', {
      signal: controller.signal,
    });

    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    controller.abort(reason);

    // The first request meets the aborted signal before it can leave.
    const unsent = mcp.fetch('https://mcp.example/b', {
      signal: controller.signal,
    });

    const inFlight = await sent.catch((error: unknown) => error);
    const refused = await unsent.catch((error: unknown) => error);

    expect(inFlight).toBe(reason);
    expect(inFlight).not.toBeInstanceOf(McpNotSentError);
    expect(refused).toBeInstanceOf(McpNotSentError);
    expect(refused).toMatchObject({ cause: reason });
    // Marking the first must not mark the shared reason.
    expect(inFlight).toBe(reason);
    expect(reason).not.toBeInstanceOf(McpNotSentError);
  });
});
