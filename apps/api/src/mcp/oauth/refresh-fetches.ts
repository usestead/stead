import {
  createMcpFetch,
  type McpEgressSource,
  type McpFetch,
  type McpFetchDeps,
  type McpFetchFunction,
} from '../egress/mcp-fetch';

/**
 * The `oauth-request` fetches of refreshes and revocations. They belong to
 * the grant store's owner, not to a connection: a connection that closes
 * must not abort a refresh that another caller waits for. Each source has its
 * own fetch, so a request is admitted only with the exemption of the entry
 * that made it. Once disposed, no fetch is created again.
 */
export class McpRefreshFetches {
  private readonly fetches = new Map<string, McpFetch>();
  private disposed = false;

  constructor(
    private readonly deps: Pick<McpFetchDeps, 'privateHosts' | 'resolve'> & {
      readonly deadlineMs: number;
      readonly fetch?: McpFetchDeps['fetch'];
    },
  ) {}

  fetchFor(source: McpEgressSource): McpFetchFunction {
    // A throw here comes before any request, so the refresh sent nothing.
    if (this.disposed) throw new Error('The refresh fetches are disposed.');

    const id = JSON.stringify(source);
    const existing = this.fetches.get(id);

    if (existing !== undefined) return existing.fetch;

    const created = createMcpFetch({
      mode: { kind: 'oauth-request', deadlineMs: this.deps.deadlineMs },
      source,
      privateHosts: this.deps.privateHosts,
      resolve: this.deps.resolve,
      ...(this.deps.fetch !== undefined && { fetch: this.deps.fetch }),
    });

    this.fetches.set(id, created);

    return created.fetch;
  }

  /** Aborts what is in flight, closes every socket, and refuses any later fetch. */
  dispose(): void {
    this.disposed = true;

    for (const fetch of this.fetches.values()) fetch.dispose();
    this.fetches.clear();
  }
}
