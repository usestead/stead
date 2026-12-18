import type { McpGrantAccess } from './grant-access';
import { discoverMcpOAuth } from './discovery';
import {
  createMcpFetch,
  type McpFetch,
  type McpFetchDeps,
} from '../egress/mcp-fetch';
import { createOAuthConnectionFetch } from './oauth-connection-fetch';

export type McpOAuthServer = {
  readonly serverId: string;
  readonly url: string;
  readonly oauth: Readonly<{ scope?: string; authorizationServer?: string }>;
};

/** What a server's OAuth state is when a connection is about to open. */
export type McpOAuthOpening =
  | {
      /** No usable grant: the server is `auth` and nothing was sent to it. */
      readonly kind: 'auth';
      readonly resource: string;
      readonly fingerprint: string;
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
      /** Closes the sockets of the connection and of its refreshes. */
      readonly dispose: () => void;
    };

export type McpOAuthConnector = {
  /** Discovers the server and reads its grant. A discovery failure throws. */
  readonly open: (server: McpOAuthServer) => Promise<McpOAuthOpening>;
  /** The ids and generations of every installation grant of one resource. */
  readonly fingerprint: (resource: string) => Promise<string>;
  /** Aborts the refreshes in flight and closes their sockets: at shutdown. */
  readonly dispose: () => void;
};

export type OperatorConnectorDeps = {
  readonly access: Pick<
    McpGrantAccess,
    | 'fingerprint'
    | 'isUsable'
    | 'current'
    | 'recover'
    | 'markNeedsLogin'
    | 'recordChallengeScope'
    | 'register'
  >;
  /** Closes what the grant access owns. */
  readonly dispose: () => void;
  readonly privateHosts: McpFetchDeps['privateHosts'];
  /** The installation's protected set, which a read grant adds its tokens to. */
  readonly protectedValues: () => ReadonlyArray<string>;
  readonly resolve: McpFetchDeps['resolve'];
  /** The transport under the admitted fetch: the one seam of `createMcpFetch`. */
  readonly fetch?: McpFetchDeps['fetch'];
};

function fetchFor(
  deps: OperatorConnectorDeps,
  server: McpOAuthServer,
  mode: McpFetchDeps['mode'],
): McpFetch {
  return createMcpFetch({
    mode,
    source: {
      kind: 'operator',
      serverUrl: server.url,
      ...(server.oauth.authorizationServer !== undefined && {
        authorizationServer: server.oauth.authorizationServer,
      }),
    },
    privateHosts: deps.privateHosts,
    resolve: deps.resolve,
    ...(deps.fetch !== undefined && { fetch: deps.fetch }),
  });
}

/** The connection of a server that has a usable grant. */
function connectionOf(
  deps: OperatorConnectorDeps,
  server: McpOAuthServer,
  discovery: { resource: string; issuer: string; fingerprint: string },
): McpOAuthOpening {
  const connection = fetchFor(deps, server, { kind: 'connection' });
  let lost = false;

  return {
    kind: 'connection',
    resource: discovery.resource,
    fingerprint: discovery.fingerprint,
    fetch: createOAuthConnectionFetch({
      send: connection.fetch,
      access: deps.access,
      key: discovery,
      onLostAccess: () => {
        lost = true;
      },
    }),
    protectedValues: deps.protectedValues,
    lostAccess: () => lost,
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

  deps.access.register(discovery, {
    url: server.url,
    ...(server.oauth.authorizationServer !== undefined && {
      authorizationServer: server.oauth.authorizationServer,
    }),
  });

  // Read before the grant, so a login in between counts as a change.
  const fingerprint = await deps.access.fingerprint(discovery.resource);

  if (!(await deps.access.isUsable(discovery))) {
    return { kind: 'auth', resource: discovery.resource, fingerprint };
  }

  return connectionOf(deps, server, { ...discovery, fingerprint });
}

/** The OAuth side of the operator runtime: installation grants only. */
export function createOperatorConnector(
  deps: OperatorConnectorDeps,
): McpOAuthConnector {
  return {
    fingerprint: (resource) => deps.access.fingerprint(resource),
    dispose: deps.dispose,
    open: async (server) => {
      // Discovery only: a refresh uses the fetches that the grant access owns.
      const requests = fetchFor(deps, server, { kind: 'oauth-request' });

      try {
        return await openServer(deps, server, requests);
      } finally {
        requests.dispose();
      }
    },
  };
}
