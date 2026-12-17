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
} from '../transport/connection';
import type { ResolveHost, ResolvedAddress } from '../transport/http-client';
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

export type McpFetchDeps = {
  readonly source: McpEgressSource;
  /** Operator configuration only: `mcpOAuth.privateHosts`. */
  readonly privateHosts: ReadonlyArray<McpPrivateHost>;
  readonly resolve: ResolveHost;
  readonly fetch?: typeof undiciFetch;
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

/** Headers must arrive within 10 s, as for a web read. */
const HEADERS_TIMEOUT_MS = 10_000;

/** An SSE stream can idle longer than undici's 300 s body default. The caller's signal bounds it. */
const NO_BODY_TIMEOUT = 0;

const HTTPS_DEFAULT_PORT = 443;

function effectivePort(url: URL): number {
  return url.port === '' ? HTTPS_DEFAULT_PORT : Number(url.port);
}

function isListed(url: URL, privateHosts: ReadonlyArray<McpPrivateHost>) {
  const host = url.hostname.replaceAll(/^\[|\]$/gu, '');
  const port = effectivePort(url);

  return privateHosts.some(
    (entry) =>
      entry.host === host && (entry.port === undefined || entry.port === port),
  );
}

/** An operator server's own host and its named authorization server keep today's allowance. */
function isOperatorOwnHost(url: URL, source: McpEgressSource): boolean {
  if (source.kind !== 'operator') return false;

  return [source.serverUrl, source.authorizationServer].some(
    (own) => own !== undefined && URL.parse(own)?.host === url.host,
  );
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

/** One agent per resolved answer, so a long-lived client reuses its sockets. */
function createAgentPool() {
  const agents = new Map<string, Agent>();

  return {
    agentFor(hostname: string, admitted: ReadonlyArray<ResolvedAddress>) {
      const key = JSON.stringify([hostname, admitted.map((a) => a.address)]);
      const existing = agents.get(key);

      if (existing !== undefined) return existing;

      const agent = new Agent({
        allowH2: false,
        headersTimeout: HEADERS_TIMEOUT_MS,
        bodyTimeout: NO_BODY_TIMEOUT,
        connect: { lookup: pinnedLookup(hostname, admitted) },
      });

      agents.set(key, agent);

      return agent;
    },
    destroy() {
      for (const agent of agents.values()) void agent.destroy();
      agents.clear();
    },
  };
}

/** Resolves `url` once and returns the addresses that admission accepts. */
async function admitRequest(
  url: URL,
  signal: AbortSignal | null | undefined,
  deps: McpFetchDeps,
): Promise<Array<ResolvedAddress>> {
  if (url.protocol !== 'https:') throw new McpEgressError('insecure_url');

  if (isMetadataHostName(url.hostname)) {
    throw new McpEgressError('address_refused');
  }

  signal?.throwIfAborted();

  const resolution = await resolveRequestAddresses(
    url,
    signal ?? new AbortController().signal,
    new Map(),
    deps.resolve,
  );

  if (resolution.kind === 'aborted') signal?.throwIfAborted();

  if (resolution.kind !== 'addresses') throw new McpEgressError('unresolved');

  const admitted = admitMcpAddresses(url, resolution.addresses, deps);

  if (admitted.length === 0) throw new McpEgressError('address_refused');

  return admitted;
}

/**
 * The fetch for OAuth requests and connections of an MCP server. It resolves
 * the host once per request, judges every address, and pins the socket to the
 * admitted set. It follows no redirect: a 3xx answer comes back as it is, and
 * the caller's next request is judged again.
 */
export function createMcpFetch(deps: McpFetchDeps): McpFetch {
  const send = deps.fetch ?? undiciFetch;
  const pool = createAgentPool();

  return {
    fetch: async (input, init) => {
      const url = new URL(input);
      const admitted = await admitRequest(url, init?.signal, deps);

      return send(input, {
        ...init,
        redirect: 'manual',
        dispatcher: pool.agentFor(url.hostname, admitted),
      });
    },
    dispose: () => pool.destroy(),
  };
}
