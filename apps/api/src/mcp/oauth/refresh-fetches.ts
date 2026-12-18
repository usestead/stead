import { canonicalGrantKey } from '../../credential-store/mcp-grant-key';
import {
  createMcpFetch,
  type McpEgressSource,
  type McpFetch,
  type McpFetchDeps,
  type McpFetchFunction,
} from '../egress/mcp-fetch';

/** The operator entry that a grant serves: what admission exempts for its own hosts. */
export type RefreshServer = Extract<McpEgressSource, { kind: 'operator' }>;

type Key = { readonly resource: string; readonly issuer: string };

const WORKSPACE: McpEgressSource = { kind: 'workspace' };

const keyOf = (key: Key) => {
  const canonical = canonicalGrantKey(key);

  return `${canonical.resource}\n${canonical.issuer}`;
};

/**
 * The `oauth-request` fetches of refreshes and revocations. They belong to
 * the grant store's owner, not to a connection: a connection that closes
 * must not abort a refresh that another caller waits for. A grant that no
 * entry registered is admitted as a Workspace URL, with the fixed refusal
 * set and no exemption. Two entries may name one resource and issuer under
 * other URLs, so each source has its own fetch and a registration disposes
 * none: it never aborts a refresh in flight.
 */
export class McpRefreshFetches {
  private readonly servers = new Map<string, RefreshServer>();
  private readonly fetches = new Map<string, McpFetch>();

  constructor(
    private readonly deps: Pick<McpFetchDeps, 'privateHosts' | 'resolve'> & {
      readonly deadlineMs: number;
      readonly fetch?: McpFetchDeps['fetch'];
    },
  ) {}

  /** Names the operator entry that a grant key serves, for the exemption of its own hosts. */
  register(key: Key, server: RefreshServer): void {
    this.servers.set(keyOf(key), server);
  }

  fetchFor(key: Key): McpFetchFunction {
    const id = keyOf(key);
    const source = this.servers.get(id) ?? WORKSPACE;

    const cacheKey =
      source.kind === 'operator'
        ? `${id}\n${source.serverUrl}\n${source.authorizationServer ?? ''}`
        : id;

    const existing = this.fetches.get(cacheKey);

    if (existing !== undefined) return existing.fetch;

    const created = createMcpFetch({
      mode: { kind: 'oauth-request', deadlineMs: this.deps.deadlineMs },
      source,
      privateHosts: this.deps.privateHosts,
      resolve: this.deps.resolve,
      ...(this.deps.fetch !== undefined && { fetch: this.deps.fetch }),
    });

    this.fetches.set(cacheKey, created);

    return created.fetch;
  }

  /** Aborts what is in flight and closes every socket. */
  dispose(): void {
    for (const fetch of this.fetches.values()) fetch.dispose();
    this.fetches.clear();
  }
}
