import type { McpGrantStore } from '../../credential-store/mcp-grant-store';
import type { McpRefreshFetches } from './refresh-fetches';
import { discoverMcpOAuth } from './discovery';
import {
  createMcpFetch,
  type McpEgressSource,
  type McpFetch,
  type McpFetchDeps,
} from '../egress/mcp-fetch';
import { createOAuthConnectionFetch } from './oauth-connection-fetch';

export type McpOAuthServer = {
  readonly serverId: string;
  readonly url: string;
  readonly oauth: Readonly<{ scope?: string; authorizationServer?: string }>;
};

/**
 * What an owner must do for a server in `auth`, and the issuer that the
 * discovery named: Connect when no usable grant exists, Confirm when a usable
 * grant exists and no binding applies. Only owner-scoped servers name one.
 */
export type McpOAuthLogin = {
  readonly issuer: string;
  readonly action: 'connect' | 'confirm';
};

/** What a server's OAuth state is when a connection is about to open. */
export type McpOAuthOpening =
  | {
      /** No usable grant: the server is `auth` and nothing was sent to it. */
      readonly kind: 'auth';
      readonly resource: string;
      readonly fingerprint: string;
      readonly login?: McpOAuthLogin;
    }
  | {
      readonly kind: 'connection';
      readonly resource: string;
      readonly fingerprint: string;
      /** The fetch of the connection: it reads the grant on each request. */
      readonly fetch: typeof fetch;
      /** The values to keep out of results, read at every use: tokens rotate. */
      readonly protectedValues: () => ReadonlyArray<string>;
      /** True once a request lost access: only a new login recovers it. */
      readonly lostAccess: () => boolean;
      /**
       * The fingerprint for the auth record of a lost access: the grants of
       * the resource with the one that the failed request used. Before a
       * loss, or when the store could not be read, the opening's fingerprint.
       */
      readonly authFingerprint: () => string;
      /** Closes the sockets of the connection and of its refreshes. */
      readonly dispose: () => void;
      /** What the owner must do after a lost access, for an owner-scoped server. */
      readonly lostLogin?: () => McpOAuthLogin | undefined;
      /**
       * Reads the grant and the binding again without a request, for an
       * owner-scoped server: when one is gone, `lostAccess` turns true.
       */
      readonly checkAccess?: () => Promise<void>;
    };

export type McpOAuthConnector = {
  /** Discovers the server and reads its grant. A discovery failure throws. */
  readonly open: (server: McpOAuthServer) => Promise<McpOAuthOpening>;
  /**
   * The ids and generations of every grant of one resource that `server`
   * can use, and for a Workspace entry the bindings that name it.
   */
  readonly fingerprint: (
    resource: string,
    server: McpOAuthServer,
  ) => Promise<string>;
  /** Aborts the refreshes in flight and closes their sockets: at shutdown. */
  readonly dispose: () => void;
};

type GrantAccess = Pick<
  McpGrantStore,
  | 'fingerprint'
  | 'opening'
  | 'fingerprintAsSeen'
  | 'current'
  | 'recover'
  | 'markNeedsLogin'
  | 'recordChallengeScope'
>;

export type OperatorConnectorDeps = {
  /**
   * The grants as one source reaches them: its refreshes and revocations are
   * admitted with that source's exemption and no other's.
   */
  readonly access: (source: McpEgressSource) => GrantAccess;
  /** The fetches of refreshes and revocations. */
  readonly fetches: Pick<McpRefreshFetches, 'dispose'>;
  readonly privateHosts: McpFetchDeps['privateHosts'];
  /** The installation's protected set, which a read grant adds its tokens to. */
  readonly protectedValues: () => ReadonlyArray<string>;
  readonly resolve: McpFetchDeps['resolve'];
  /** The transport under the admitted fetch: the one seam of `createMcpFetch`. */
  readonly fetch?: McpFetchDeps['fetch'];
};

/** The egress source of an operator entry: its own hosts are exempt from admission. */
function operatorSource(
  server: McpOAuthServer,
): Extract<McpEgressSource, { kind: 'operator' }> {
  return {
    kind: 'operator',
    serverUrl: server.url,
    ...(server.oauth.authorizationServer !== undefined && {
      authorizationServer: server.oauth.authorizationServer,
    }),
  };
}

function fetchFor(
  deps: OperatorConnectorDeps,
  server: McpOAuthServer,
  mode: McpFetchDeps['mode'],
): McpFetch {
  return createMcpFetch({
    mode,
    source: operatorSource(server),
    privateHosts: deps.privateHosts,
    resolve: deps.resolve,
    ...(deps.fetch !== undefined && { fetch: deps.fetch }),
  });
}

/** The connection of a server that has a usable grant. */
function connectionOf(
  deps: OperatorConnectorDeps,
  server: McpOAuthServer,
  access: GrantAccess,
  discovery: { resource: string; issuer: string; fingerprint: string },
): McpOAuthOpening {
  const connection = fetchFor(deps, server, { kind: 'connection' });
  let lost = false;
  let lostFingerprint: string | undefined;

  return {
    kind: 'connection',
    resource: discovery.resource,
    fingerprint: discovery.fingerprint,
    fetch: createOAuthConnectionFetch({
      send: connection.fetch,
      access,
      key: discovery,
      onLostAccess: (fingerprint) => {
        lost = true;
        lostFingerprint = fingerprint;
      },
    }),
    protectedValues: deps.protectedValues,
    lostAccess: () => lost,
    authFingerprint: () => lostFingerprint ?? discovery.fingerprint,
    dispose: () => connection.dispose(),
  };
}

async function openServer(
  deps: OperatorConnectorDeps,
  server: McpOAuthServer,
  requests: McpFetch,
): Promise<McpOAuthOpening> {
  const discovery = await discoverMcpOAuth({
    serverUrl: server.url,
    ...(server.oauth.authorizationServer !== undefined && {
      authorizationServer: server.oauth.authorizationServer,
    }),
    fetch: requests.fetch,
  });

  const access = deps.access(operatorSource(server));

  // One read: the fingerprint is the state of the grant this opening used.
  const { usable, fingerprint } = await access.opening(discovery);

  if (!usable) {
    return { kind: 'auth', resource: discovery.resource, fingerprint };
  }

  return connectionOf(deps, server, access, { ...discovery, fingerprint });
}

/** The OAuth side of the operator runtime: installation grants only. */
export function createOperatorConnector(
  deps: OperatorConnectorDeps,
): McpOAuthConnector {
  return {
    // A read: no request is sent, so no entry's exemption applies.
    fingerprint: (resource) =>
      deps.access({ kind: 'workspace' }).fingerprint(resource),
    dispose: () => deps.fetches.dispose(),
    open: async (server) => {
      // Discovery only: a refresh uses the fetches that `fetches` owns.
      const requests = fetchFor(deps, server, { kind: 'oauth-request' });

      try {
        return await openServer(deps, server, requests);
      } finally {
        requests.dispose();
      }
    },
  };
}
