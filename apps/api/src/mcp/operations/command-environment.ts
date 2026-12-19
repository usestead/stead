import type { CredentialKeyRing } from '../../credential-store/credential-keys';
import type { McpClientRegistrations } from '../../credential-store/mcp-client-registrations';
import type { McpGrants } from '../../credential-store/mcp-grants';
import { protectStoredValue } from '../../instance-config/configured-credentials';
import type { SteadConfig } from '../../instance-config/stead-config';
import type { ResolveHost } from '../../web/egress';
import {
  createMcpFetch,
  type McpFetch,
  type McpFetchFunction,
} from '../egress/mcp-fetch';
import type { McpClientRegistry } from '../oauth/client-registry';
import {
  isUsableRedirectOrigin,
  issuerRedirectUri,
} from '../oauth/client-document';
import type {
  McpCommandDependencies,
  OperatorOAuthServer,
} from './cli-commands';
import { definitionDigest } from '../oauth/definition-digest';
import { discoverMcpOAuth } from '../oauth/discovery';
import { startInstallationLogin } from '../oauth/installation-login';
import { revokeRefreshToken, type RevocationClient } from '../oauth/revocation';

/** The operator entries that have `oauth` on. */
export function operatorOAuthServers(
  config: Pick<SteadConfig, 'mcpServers'>,
): ReadonlyArray<OperatorOAuthServer> {
  return Object.entries(config.mcpServers).flatMap(([serverId, entry]) =>
    entry.type === 'streamable-http' && entry.oauth !== undefined
      ? [
          {
            serverId,
            transport: entry.type,
            url: entry.url,
            oauth: entry.oauth,
          },
        ]
      : [],
  );
}

export type CommandEnvironment = {
  /**
   * The configuration of the command's Nest context, loaded once. It is the
   * object every reader of protected values consults, so a secret protected
   * here is redacted everywhere.
   */
  readonly config: SteadConfig;
  /** Reads the configuration from disk again: the completion's digest check compares against what is on disk now. */
  readonly reloadConfig: () => SteadConfig;
  readonly ring: CredentialKeyRing;
  readonly grants: Pick<McpGrants, 'summary' | 'remove' | 'save' | 'fence'>;
  readonly registrations: Pick<McpClientRegistrations, 'find'>;
  /** Absent for `status` and `disconnect`, which register no client. */
  readonly registry?: Pick<
    McpClientRegistry,
    'resolveClient' | 'rejectExchange'
  >;
  /** The first `WEB_ORIGIN` entry: the redirect URIs derive from it. */
  readonly webOrigin: string;
  readonly resolve: ResolveHost;
  readonly lines: AsyncIterable<string>;
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
  readonly now?: () => number;
};

/** The client credentials a revocation presents: configured, else the stored registration. */
export async function revocationClient(
  env: CommandEnvironment,
  config: SteadConfig,
  grant: { readonly issuer: string; readonly clientId: string },
  method: RevocationClient['tokenEndpointAuthMethod'],
): Promise<RevocationClient> {
  const configured = config.mcpOAuth.clients.find(
    (client) =>
      client.issuer === grant.issuer && client.clientId === grant.clientId,
  );

  const secret =
    configured?.clientSecret ??
    (await env.registrations
      .find(grant.issuer)
      .then((registration) =>
        registration?.clientId === grant.clientId
          ? registration.clientSecret
          : undefined,
      ));

  return {
    clientId: grant.clientId,
    tokenEndpointAuthMethod: method,
    ...(secret !== undefined && { clientSecret: secret }),
  };
}

type FetchSource = {
  readonly fetchFor: (server: OperatorOAuthServer) => McpFetchFunction;
};

/** Each server gets its own admitted fetch, built for that entry. */
function fetchFactory(env: CommandEnvironment, open: Array<McpFetch>) {
  return (server: OperatorOAuthServer): McpFetchFunction => {
    const guarded = createMcpFetch({
      mode: { kind: 'oauth-request' },
      source: {
        kind: 'operator',
        serverUrl: server.url,
        ...(server.oauth.authorizationServer !== undefined && {
          authorizationServer: server.oauth.authorizationServer,
        }),
      },
      privateHosts: env.config.mcpOAuth.privateHosts,
      resolve: env.resolve,
    });

    open.push(guarded);

    return guarded.fetch;
  };
}

/** What a revocation needs of a removed grant, and nothing when the key was lost. */
function grantsAdapter(
  env: CommandEnvironment,
): McpCommandDependencies['grants'] {
  return {
    summary: (key) => env.grants.summary(key),
    remove: async (key) => {
      const removed = await env.grants.remove(key);

      if (!removed.deleted) return { deleted: false };

      const { grant } = removed;

      return grant === undefined
        ? { deleted: true }
        : {
            deleted: true,
            grant: {
              clientId: grant.clientId,
              tokenEndpointAuthMethod: grant.tokenEndpointAuthMethod,
              ...(grant.refreshToken !== undefined && {
                refreshToken: grant.refreshToken,
              }),
            },
          };
    },
  };
}

/**
 * Adds a login secret to the configuration of the command's Nest context,
 * the object that every reader of protected values consults. A reloaded
 * configuration is a throwaway: protecting into it redacts nothing.
 */
export function protectLoginSecret(
  env: Pick<CommandEnvironment, 'config'>,
  value: string,
): void {
  protectStoredValue(env.config, value);
}

function loginStarter(
  env: CommandEnvironment,
  { fetchFor }: FetchSource,
): McpCommandDependencies['startLogin'] {
  return (server, digest) => {
    const { registry } = env;

    if (registry === undefined) throw new Error('no client registry');

    return startInstallationLogin(
      {
        registry,
        grants: env.grants,
        fetch: fetchFor(server),
        protect: (value) => protectLoginSecret(env, value),
        now: env.now ?? Date.now,
      },
      server,
      digest,
    );
  };
}

function revoker(
  env: CommandEnvironment,
  fetchFor: FetchSource['fetchFor'],
): McpCommandDependencies['revoke'] {
  return async (server, discovery, grant) =>
    revokeRefreshToken({
      metadata: discovery.metadata,
      refreshToken: grant.refreshToken,
      client: await revocationClient(
        env,
        env.config,
        { issuer: discovery.issuer, clientId: grant.clientId },
        grant.tokenEndpointAuthMethod,
      ),
      fetch: fetchFor(server),
    });
}

/**
 * Wires the three commands to the real pieces. Every fetch is disposed when
 * the command ends.
 */
export function createMcpCommandDependencies(env: CommandEnvironment) {
  const open: Array<McpFetch> = [];
  const fetchFor = fetchFactory(env, open);

  const deps: McpCommandDependencies = {
    servers: () => operatorOAuthServers(env.config),
    currentServers: () => operatorOAuthServers(env.reloadConfig()),
    digest: (server) => definitionDigest(env.ring, server),
    startLogin: loginStarter(env, { fetchFor }),
    discover: (server) =>
      discoverMcpOAuth({
        serverUrl: server.url,
        ...(server.oauth.authorizationServer !== undefined && {
          authorizationServer: server.oauth.authorizationServer,
        }),
        fetch: fetchFor(server),
      }),
    grants: grantsAdapter(env),
    revoke: revoker(env, fetchFor),
    configuredClients: () =>
      env.config.mcpOAuth.clients.map(({ issuer }) => ({
        issuer,
        ...(isUsableRedirectOrigin(env.webOrigin) && {
          redirectUri: issuerRedirectUri(env.webOrigin, issuer),
        }),
      })),
    lines: env.lines,
    out: env.out,
    err: env.err,
  };

  return {
    deps,
    dispose: () => {
      for (const guarded of open) guarded.dispose();
    },
  };
}
