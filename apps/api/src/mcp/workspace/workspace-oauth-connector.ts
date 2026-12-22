import {
  canonicalResourceKey,
  type BindingTarget,
} from '../../credential-store/mcp-grants';
import type { CredentialKeyRing } from '../../credential-store/credential-keys';
import type { McpGrantStore } from '../../credential-store/mcp-grant-store';
import type { McpGrantBindingRow } from '../../db/schema';
import { discoverMcpOAuth, type McpDiscoveryResult } from '../oauth/discovery';
import { definitionDigestMatches } from '../oauth/definition-digest';
import {
  createMcpFetch,
  type McpFetch,
  type McpFetchDeps,
} from '../egress/mcp-fetch';
import {
  createOAuthConnectionFetch,
  McpGrantUnavailableError,
  toGlobalResponse,
} from '../oauth/oauth-connection-fetch';
import type {
  McpOAuthConnector,
  McpOAuthLogin,
  McpOAuthOpening,
  McpOAuthServer,
} from '../oauth/operator-connector';
import { ownerLoginFetch } from '../owner-logins/owner-login';
import { workspaceEntryFacts } from '../owner-logins/owner-binding';
import { isOperatorName } from './workspace-mcp-entries';

/** The grant reads of one owner, admitted as a Workspace source. */
export type WorkspaceGrantAccess = Pick<
  McpGrantStore,
  | 'fingerprint'
  | 'opening'
  | 'fingerprintAsSeen'
  | 'current'
  | 'recover'
  | 'markNeedsLogin'
  | 'recordChallengeScope'
>;

export type WorkspaceConnectorDeps = {
  readonly ring: CredentialKeyRing;
  /** The grants of one owner on that owner's lane, never the installation's. */
  readonly access: (ownerUserId: string) => WorkspaceGrantAccess;
  readonly bindings: {
    readonly ofEntry: (
      ownerUserId: string,
      target: BindingTarget,
      serverName: string,
    ) => Promise<ReadonlyArray<McpGrantBindingRow>>;
  };
  /** The operator server ids: an entry with one of them never gets a token (C4). */
  readonly operatorServerIds: () => ReadonlyArray<string>;
  /** `mcpOAuth.privateHosts`: exempt for authorization-server requests only (S13). */
  readonly privateHosts: McpFetchDeps['privateHosts'];
  readonly resolve: McpFetchDeps['resolve'];
  readonly protectedValues: () => ReadonlyArray<string>;
  /** The transport under the admitted fetch: the one seam of `createMcpFetch`. */
  readonly fetch?: McpFetchDeps['fetch'];
  /** Closes the sockets of the refreshes: at shutdown. */
  readonly dispose?: () => void;
};

/** The owner's own declaration (D9): it admits its server, so no grant binding applies. */
export const OWNER_DECLARED = 'owner-declared';

/** The owner and the Workspace root of one client set, and whether an attempt holds it. */
export type WorkspaceConnectorScope = {
  readonly ownerUserId: string;
  /** The Workspace root whose bindings must apply (D8), or the owner's declaration. */
  readonly target: BindingTarget | typeof OWNER_DECLARED;
  /** True only while a Run attempt of an owner origin holds the client set (D7). */
  readonly inAttempt: () => boolean;
};

/** The bindings of the entry whose digest names the entry as it is now, for its resource. */
function matchingBindings(
  deps: WorkspaceConnectorDeps,
  server: McpOAuthServer,
  resource: string,
  rows: ReadonlyArray<McpGrantBindingRow>,
): ReadonlyArray<McpGrantBindingRow> {
  const facts = workspaceEntryFacts(server.serverId, {
    url: server.url,
    ...(server.oauth.scope !== undefined && { scope: server.oauth.scope }),
  });

  const canonical = canonicalResourceKey(resource);

  return rows.filter(
    (row) =>
      row.resource === canonical &&
      definitionDigestMatches(deps.ring, facts, {
        digest: row.definitionDigest,
        keyId: row.digestKeyId,
      }),
  );
}

/** The grants of the resource and the bindings that name this entry, as one record. */
function fingerprintWith(
  grants: string,
  bindings: ReadonlyArray<McpGrantBindingRow>,
): string {
  const ids = bindings.map((row) => row.id).toSorted();

  return `${grants}|${ids.join(',')}`;
}

/** The transport of a connection, with the binding check before each send. */
function guarded(
  guard: () => Promise<void>,
  transport: McpFetch,
): McpFetch['fetch'] {
  return async (target, init) => {
    await guard();

    return transport.fetch(target, init);
  };
}

/** Whether the connection lost access, the record of the loss, and what the owner must do. */
type Loss = { lost: boolean; fingerprint?: string; login?: McpOAuthLogin };

function lose(
  loss: Loss,
  seen: string | undefined,
  login: McpOAuthLogin | undefined,
): void {
  loss.lost = true;
  loss.fingerprint = seen;
  loss.login = login;
}

type Connection = {
  readonly guard: () => Promise<void>;
  readonly transport: McpFetch;
  readonly granted: typeof fetch;
};

class WorkspaceEntry {
  constructor(
    private readonly deps: WorkspaceConnectorDeps,
    private readonly scope: WorkspaceConnectorScope,
    private readonly server: McpOAuthServer,
  ) {}

  private bindingRows(): Promise<ReadonlyArray<McpGrantBindingRow>> {
    const { target } = this.scope;

    if (target === OWNER_DECLARED) return Promise.resolve([]);

    return this.deps.bindings.ofEntry(
      this.scope.ownerUserId,
      target,
      this.server.serverId,
    );
  }

  private collides(): boolean {
    return isOperatorName(this.server.serverId, this.deps.operatorServerIds());
  }

  /** Whether a binding applies to the grant key, and the bindings that name this entry. */
  async applying(
    key: McpDiscoveryResult,
  ): Promise<{ applies: boolean; matched: ReadonlyArray<McpGrantBindingRow> }> {
    const matched = matchingBindings(
      this.deps,
      this.server,
      key.resource,
      await this.bindingRows(),
    );

    const bound =
      this.scope.target === OWNER_DECLARED ||
      matched.some((row) => row.issuer === key.issuer);

    return { applies: !this.collides() && bound, matched };
  }

  async fingerprint(
    access: WorkspaceGrantAccess,
    resource: string,
  ): Promise<string> {
    const [grants, rows] = await Promise.all([
      access.fingerprint(resource),
      this.bindingRows(),
    ]);

    return fingerprintWith(
      grants,
      matchingBindings(this.deps, this.server, resource, rows),
    );
  }

  async open(): Promise<McpOAuthOpening> {
    // Outside an attempt the client set connects to nothing (D7).
    if (!this.scope.inAttempt()) throw new McpGrantUnavailableError();

    const requests = ownerLoginFetch(
      this.deps.privateHosts,
      this.deps.resolve,
      this.deps.fetch,
    );

    let discovery: McpDiscoveryResult;

    try {
      discovery = await discoverMcpOAuth({
        serverUrl: this.server.url,
        fetch: requests.authorization,
        resourceFetch: requests.resource,
      });
    } finally {
      requests.dispose();
    }

    const access = this.deps.access(this.scope.ownerUserId);
    const opening = await access.opening(discovery);
    const binding = await this.applying(discovery);
    const fingerprint = fingerprintWith(opening.fingerprint, binding.matched);

    // A grant with no binding of this root and digest is never used (D8).
    if (!opening.usable || !binding.applies) {
      return {
        kind: 'auth',
        resource: discovery.resource,
        fingerprint,
        // A usable grant needs only the owner's approval of this entry (D8).
        login: {
          issuer: discovery.issuer,
          action: opening.usable ? 'confirm' : 'connect',
        },
      };
    }

    return this.connection(access, discovery, binding.matched, fingerprint);
  }

  /**
   * The connection of an entry that a binding allows. The binding check runs
   * before the grant is read and before every send, a recovery after a `401`
   * included. The record of a rejected grant keeps the bindings it was opened
   * with, so its own `needs_login` write is no change.
   */
  private connection(
    access: WorkspaceGrantAccess,
    discovery: McpDiscoveryResult,
    matched: ReadonlyArray<McpGrantBindingRow>,
    fingerprint: string,
  ): McpOAuthOpening {
    const transport = this.transport();
    const loss: Loss = { lost: false };
    const guard = () => this.checkBinding(access, discovery, loss);

    const granted = createOAuthConnectionFetch({
      send: guarded(guard, transport),
      access,
      key: discovery,
      onLostAccess: (seen) =>
        lose(loss, seen === undefined ? seen : fingerprintWith(seen, matched), {
          issuer: discovery.issuer,
          action: 'connect',
        }),
    });

    return {
      kind: 'connection',
      resource: discovery.resource,
      fingerprint,
      fetch: (input: string | URL | Request, init?: RequestInit) =>
        this.request({ guard, transport, granted }, input, init),
      protectedValues: this.deps.protectedValues,
      lostAccess: () => loss.lost,
      authFingerprint: () => loss.fingerprint ?? fingerprint,
      lostLogin: () => loss.login,
      checkAccess: () => this.checkAccess(access, discovery, guard, loss),
      dispose: () => transport.dispose(),
    };
  }

  /** The admitted fetch of the MCP server itself. */
  private transport(): McpFetch {
    // The MCP server URL of a Workspace or owner source gets no private-host exemption (S13, F9).
    return createMcpFetch({
      mode: { kind: 'connection' },
      source: {
        kind: this.scope.target === OWNER_DECLARED ? 'owner' : 'workspace',
      },
      privateHosts: [],
      resolve: this.deps.resolve,
      fetch: this.deps.fetch,
    });
  }

  /** One request: only the close outside an attempt, and the binding checked before the grant is read. */
  private async request(
    connection: Connection,
    input: string | URL | Request,
    init: RequestInit | undefined,
  ): Promise<Response> {
    if (!this.scope.inAttempt()) {
      return this.outsideAttempt(connection.transport, input, init);
    }

    await connection.guard();

    return connection.granted(input, init);
  }

  /**
   * The check before each request leaves: refused outside an attempt, and
   * refused when no binding applies any more. The binding is read again for
   * each request, so a disconnect stops the next one (C4).
   */
  private async checkBinding(
    access: WorkspaceGrantAccess,
    discovery: McpDiscoveryResult,
    loss: Loss,
  ): Promise<void> {
    if (!this.scope.inAttempt()) throw new McpGrantUnavailableError();

    if ((await this.applying(discovery)).applies) return;

    // A binding removed under a usable grant needs a new confirmation; an
    // entry named like an operator server gets no card at all.
    lose(
      loss,
      await this.fingerprint(access, discovery.resource).catch(() => undefined),
      this.collides()
        ? undefined
        : { issuer: discovery.issuer, action: 'confirm' },
    );

    throw new McpGrantUnavailableError();
  }

  /** The check of an attempt start: a disconnect takes the server down before its tools are offered. */
  private async checkAccess(
    access: WorkspaceGrantAccess,
    discovery: McpDiscoveryResult,
    guard: () => Promise<void>,
    loss: Loss,
  ): Promise<void> {
    // One read, as in `open`: a login that lands after it is a change.
    const { usable, fingerprint } = await access.opening(discovery);

    if (usable) return guard();

    const { matched } = await this.applying(discovery);

    lose(loss, fingerprintWith(fingerprint, matched), {
      issuer: discovery.issuer,
      action: 'connect',
    });
  }

  /** Only the close of the transport leaves outside an attempt, and it carries no token. */
  private async outsideAttempt(
    transport: McpFetch,
    input: string | URL | Request,
    init: RequestInit | undefined,
  ): Promise<Response> {
    if (init?.method?.toUpperCase() !== 'DELETE') {
      throw new McpGrantUnavailableError();
    }

    const headers = new Headers(init?.headers);
    headers.delete('authorization');

    return toGlobalResponse(
      await transport.fetch(input instanceof Request ? input.url : input, {
        method: 'DELETE',
        headers: Object.fromEntries(headers),
        signal: init?.signal,
      }),
    );
  }
}

/**
 * The OAuth side of one Workspace client set (D3, D8): the hub opens each
 * entry with `oauth` with the grant of the owner of the Chat, only while a
 * binding of that owner, root, and digest applies, and only inside a Run
 * attempt. The Machine never sees a token.
 */
export function createWorkspaceConnector(
  deps: WorkspaceConnectorDeps,
  scope: WorkspaceConnectorScope,
): McpOAuthConnector {
  const access = deps.access(scope.ownerUserId);

  return {
    fingerprint: (resource, server) =>
      new WorkspaceEntry(deps, scope, server).fingerprint(access, resource),
    // The refresh fetches belong to the process-wide owner of `access`.
    dispose: () => undefined,
    open: (server) => new WorkspaceEntry(deps, scope, server).open(),
  };
}
