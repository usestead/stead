import { canonicalGrantKey } from '../../credential-store/mcp-grant-key';
import {
  createMcpFetch,
  type McpEgressSource,
  type McpFetch,
  type McpFetchDeps,
  type McpFetchFunction,
} from '../egress/mcp-fetch';

/** What admission needs to know of the operator entry that a grant serves. */
export type RefreshServer = {
  readonly url: string;
  readonly authorizationServer?: string;
};

type Key = { readonly resource: string; readonly issuer: string };

const keyOf = (key: Key) => {
  const canonical = canonicalGrantKey(key);

  return `${canonical.resource}\n${canonical.issuer}`;
};

/**
 * The `oauth-request` fetches of refreshes and revocations. They belong to
 * the grant store's owner, not to a connection: a connection that closes
 * must not abort a refresh that another caller waits for. A grant that no
 * entry registered is admitted as a Workspace URL, with the fixed refusal
 * set and no exemption.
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
    const id = keyOf(key);
    const known = this.servers.get(id);

    if (
      known?.url === server.url &&
      known.authorizationServer === server.authorizationServer
    ) {
      return;
    }

    this.servers.set(id, server);
    this.fetches.get(id)?.dispose();
    this.fetches.delete(id);
  }

  fetchFor(key: Key): McpFetchFunction {
    const id = keyOf(key);
    const existing = this.fetches.get(id);

    if (existing !== undefined) return existing.fetch;

    const created = createMcpFetch({
      mode: { kind: 'oauth-request', deadlineMs: this.deps.deadlineMs },
      source: this.sourceOf(id),
      privateHosts: this.deps.privateHosts,
      resolve: this.deps.resolve,
      ...(this.deps.fetch !== undefined && { fetch: this.deps.fetch }),
    });

    this.fetches.set(id, created);

    return created.fetch;
  }

  /** Aborts what is in flight and closes every socket. */
  dispose(): void {
    for (const fetch of this.fetches.values()) fetch.dispose();
    this.fetches.clear();
  }

  private sourceOf(id: string): McpEgressSource {
    const server = this.servers.get(id);

    return server === undefined
      ? { kind: 'workspace' }
      : {
          kind: 'operator',
          serverUrl: server.url,
          ...(server.authorizationServer !== undefined && {
            authorizationServer: server.authorizationServer,
          }),
        };
  }
}
