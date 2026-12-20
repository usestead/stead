import {
  Agent,
  fetch as undiciFetch,
  type Response as UndiciResponse,
} from 'undici';

import type { McpPrivateHost } from '../../instance-config/stead-config';
import {
  admittedAddressesFor,
  pinnedLookup,
  resolveRequestAddresses,
  type ResolveHost,
  type ResolvedAddress,
} from '../../web/egress';
import { classifyAddress, isMetadataHostName } from './address-judgment';

/** Where a URL came from, which decides who may reach a private address. */
export type McpEgressSource =
  | { readonly kind: 'workspace' }
  | { readonly kind: 'owner' }
  | {
      readonly kind: 'operator';
      readonly serverUrl: string;
      readonly authorizationServer?: string;
    };

export type McpEgressFailure =
  | 'insecure_url'
  | 'address_refused'
  | 'unresolved';

/** The fixed messages never carry a URL, an address, or a host. */
const FAILURE_MESSAGES: Readonly<Record<McpEgressFailure, string>> = {
  insecure_url: 'An MCP OAuth request must use https.',
  address_refused: 'Address admission refused the MCP request.',
  unresolved: 'The MCP host could not be resolved.',
};

export class McpEgressError extends Error {
  constructor(readonly code: McpEgressFailure) {
    super(FAILURE_MESSAGES[code]);
    this.name = 'McpEgressError';
  }
}

/**
 * `oauth-request`: discovery, registration, token, and revocation. Each is
 * bounded as a whole. `connection`: an MCP connection, whose headers may wait
 * for a slow call and whose SSE stream may idle, so only the caller's signal
 * bounds it. Only a `connection` with `allowHttpForListedHost` may use `http`,
 * and only on a listed host; no caller sets it yet.
 */
export type McpFetchMode =
  | {
      readonly kind: 'oauth-request';
      /** The bound of one request; a refresh exchange passes the design's 45 s. */
      readonly deadlineMs?: number;
    }
  | { readonly kind: 'connection'; readonly allowHttpForListedHost?: boolean };

export type McpFetchDeps = {
  readonly mode: McpFetchMode;
  readonly source: McpEgressSource;
  /** Operator configuration only: `mcpOAuth.privateHosts`. */
  readonly privateHosts: ReadonlyArray<McpPrivateHost>;
  readonly resolve: ResolveHost;
  /** The transport under admission; absent, undici's own fetch. */
  readonly fetch?: typeof undiciFetch | undefined;
};

/** Undici's request and response types: the caller adapts them to its client. */
export type McpFetchFunction = (
  input: string | URL,
  init?: Parameters<typeof undiciFetch>[1],
) => Promise<UndiciResponse>;

export type McpFetch = {
  readonly fetch: McpFetchFunction;
  /** Closes the sockets of every pinned agent. */
  readonly dispose: () => void;
};

/** An OAuth request gets 10 s for its headers and 15 s in all, as for registration (design D4). */
const OAUTH_HEADERS_TIMEOUT_MS = 10_000;
export const OAUTH_REQUEST_DEADLINE_MS = 15_000;

/** An SSE stream can idle longer than undici's 300 s body default. The caller's signal bounds it. */
const NO_BODY_TIMEOUT = 0;

const HTTPS_DEFAULT_PORT = 443;
const HTTP_DEFAULT_PORT = 80;

function effectivePort(url: URL): number {
  if (url.port !== '') {
    return Number(url.port);
  }

  return url.protocol === 'http:' ? HTTP_DEFAULT_PORT : HTTPS_DEFAULT_PORT;
}

function isListed(url: URL, privateHosts: ReadonlyArray<McpPrivateHost>) {
  const host = url.hostname.replaceAll(/^\[|\]$/gu, '');
  const port = effectivePort(url);

  return privateHosts.some(
    (entry) =>
      entry.host === host && (entry.port === undefined || entry.port === port),
  );
}

/** An operator server's own host and port, and its named authorization server's, keep today's allowance. */
function isOperatorOwnHost(url: URL, source: McpEgressSource): boolean {
  if (source.kind !== 'operator') return false;

  return [source.serverUrl, source.authorizationServer].some((own) => {
    const parsed = own === undefined ? null : URL.parse(own);

    return (
      parsed !== null &&
      parsed.hostname === url.hostname &&
      effectivePort(parsed) === effectivePort(url)
    );
  });
}

/**
 * Keeps the resolved addresses that admission accepts for `url`. A host that
 * the operator lists, or that is an operator server's own host, skips the
 * fixed set. Metadata and unspecified addresses are refused for every host.
 */
export function admitMcpAddresses(
  url: URL,
  addresses: ReadonlyArray<ResolvedAddress>,
  deps: Pick<McpFetchDeps, 'source' | 'privateHosts'>,
): Array<ResolvedAddress> {
  const exempt =
    isListed(url, deps.privateHosts) || isOperatorOwnHost(url, deps.source);

  return admittedAddressesFor(url.href, addresses, (address) => {
    const judged = classifyAddress(address);

    return judged === 'public' || (judged === 'fixed_set' && exempt);
  });
}

/** The Agent options of a mode, over a lookup pinned to the admitted addresses. */
export function agentOptionsFor(
  mode: McpFetchMode,
  lookup: ReturnType<typeof pinnedLookup>,
): Agent.Options {
  const timeouts =
    mode.kind === 'oauth-request'
      ? {
          headersTimeout: mode.deadlineMs ?? OAUTH_HEADERS_TIMEOUT_MS,
          bodyTimeout: mode.deadlineMs ?? OAUTH_REQUEST_DEADLINE_MS,
        }
      : { bodyTimeout: NO_BODY_TIMEOUT };

  return { allowH2: false, ...timeouts, connect: { lookup } };
}

/**
 * One agent per host name: a changed answer closes the previous agent. A closed
 * agent cannot be destroyed, so `createMcpFetch` aborts the requests it serves.
 */
function createAgentPool(mode: McpFetchMode) {
  const agents = new Map<string, { addresses: string; agent: Agent }>();

  return {
    agentFor(hostname: string, admitted: ReadonlyArray<ResolvedAddress>) {
      const addresses = admitted
        .map((a) => a.address)
        .toSorted()
        .join(',');

      const existing = agents.get(hostname);

      if (existing?.addresses === addresses) return existing.agent;

      void existing?.agent.close();

      const agent = new Agent(
        agentOptionsFor(mode, pinnedLookup(hostname, admitted)),
      );

      agents.set(hostname, { addresses, agent });

      return agent;
    },
    destroy() {
      for (const { agent } of agents.values()) void agent.destroy();
      agents.clear();
    },
  };
}

/** `https` always; `http` only for a listed host of a `connection` that allows it. */
function isSchemeAllowed(url: URL, deps: McpFetchDeps): boolean {
  if (url.protocol === 'https:') return true;

  return (
    url.protocol === 'http:' &&
    deps.mode.kind === 'connection' &&
    deps.mode.allowHttpForListedHost === true &&
    isListed(url, deps.privateHosts)
  );
}

/** The whole-request deadline of an OAuth request; a connection has none. */
function deadlineOf(mode: McpFetchMode): AbortSignal | undefined {
  if (mode.kind !== 'oauth-request') return undefined;

  const deadline = new AbortController();

  const timer = setTimeout(() => {
    deadline.abort(new DOMException('The request timed out.', 'TimeoutError'));
  }, mode.deadlineMs ?? OAUTH_REQUEST_DEADLINE_MS);

  timer.unref();

  return deadline.signal;
}

/** Resolves `url` once and returns the addresses that admission accepts. */
async function admitRequest(
  url: URL,
  signal: AbortSignal,
  deps: McpFetchDeps,
): Promise<Array<ResolvedAddress>> {
  if (!isSchemeAllowed(url, deps)) throw new McpEgressError('insecure_url');

  if (isMetadataHostName(url.hostname)) {
    throw new McpEgressError('address_refused');
  }

  signal.throwIfAborted();

  const resolution = await resolveRequestAddresses(
    url,
    signal,
    new Map(),
    deps.resolve,
  );

  if (resolution.kind === 'aborted') signal.throwIfAborted();

  if (resolution.kind !== 'addresses') throw new McpEgressError('unresolved');

  const admitted = admitMcpAddresses(url, resolution.addresses, deps);

  if (admitted.length === 0) throw new McpEgressError('address_refused');

  return admitted;
}

/**
 * A failure before any byte of the request left, wrapped per call. The cause
 * can be an abort reason that other requests on the same signal share, so the
 * mark lives on this wrapper and never on the cause.
 */
export class McpNotSentError extends Error {
  constructor(cause: unknown) {
    super('The MCP request failed before it was sent.', { cause });
    this.name = 'McpNotSentError';
  }
}

/** Admission: a failure here sent nothing. */
async function admitBeforeSend(
  url: URL,
  signal: AbortSignal,
  deps: McpFetchDeps,
): Promise<Array<ResolvedAddress>> {
  try {
    return await admitRequest(url, signal, deps);
  } catch (error) {
    // An egress refusal is already a per-call object that names its cause.
    throw error instanceof McpEgressError ? error : new McpNotSentError(error);
  }
}

/**
 * The last check before dispatch. Nothing awaits between it and `send`, so an
 * abort that lands while the admission result was travelling back still reads
 * as not sent. A disposed fetch creates no agent and dispatches nothing.
 */
function assertNotAborted(signal: AbortSignal): void {
  try {
    signal.throwIfAborted();
  } catch (error) {
    throw new McpNotSentError(error);
  }
}

/**
 * The fetch for OAuth requests and connections of an MCP server. It resolves
 * the host once per request, judges every address, and pins the socket to the
 * admitted set. It follows no redirect: a 3xx answer comes back as it is, and
 * the caller's next request is judged again.
 */
export function createMcpFetch(deps: McpFetchDeps): McpFetch {
  const send = deps.fetch ?? undiciFetch;
  const pool = createAgentPool(deps.mode);
  const disposal = new AbortController();

  return {
    fetch: async (input, init) => {
      // Judge and dispatch one snapshot: the caller may mutate its URL later.
      const target = new URL(String(input));

      // `dispose` aborts every request, including a stream on a closed agent.
      const signal = AbortSignal.any(
        [disposal.signal, init?.signal, deadlineOf(deps.mode)].filter(
          (source): source is AbortSignal => source != null,
        ),
      );

      const admitted = await admitBeforeSend(target, signal, deps);

      assertNotAborted(signal);

      return send(target.href, {
        ...init,
        signal,
        redirect: 'manual',
        dispatcher: pool.agentFor(target.hostname, admitted),
      });
    },
    dispose: () => {
      disposal.abort();
      pool.destroy();
    },
  };
}
