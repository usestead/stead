import type { McpGrantSummary } from '../../credential-store/mcp-grants';
import type {
  McpOAuthServerSettings,
  McpTokenEndpointAuthMethod,
} from '../../instance-config/stead-config';
import type { McpDiscoveryResult } from '../oauth/discovery';
import type { InstallationLogin } from '../oauth/installation-login';
import { McpOAuthError } from '../oauth/oauth-failure';

/** What an operator entry with `oauth` on offers the commands. */
export type OperatorOAuthServer = {
  readonly serverId: string;
  /** The entry's configured `type`. */
  readonly transport: 'streamable-http';
  readonly url: string;
  readonly oauth: McpOAuthServerSettings;
};

export type RemovedGrant = {
  readonly refreshToken?: string;
  readonly clientId: string;
  readonly tokenEndpointAuthMethod: McpTokenEndpointAuthMethod;
};

export type RevocationOutcome = 'confirmed' | 'failed' | 'not_listed';

export type McpCommandDependencies = {
  /** The entries of the configuration this command loaded once. */
  readonly servers: () => ReadonlyArray<OperatorOAuthServer>;
  /** Reads the configuration from disk again: only the completion's digest check uses it. */
  readonly currentServers: () => ReadonlyArray<OperatorOAuthServer>;
  /** The keyed digest of one definition. Throws `key_missing` without a key. */
  readonly digest: (server: OperatorOAuthServer) => string;
  readonly startLogin: (
    server: OperatorOAuthServer,
    digest: string,
  ) => Promise<InstallationLogin>;
  readonly discover: (
    server: OperatorOAuthServer,
  ) => Promise<McpDiscoveryResult>;
  readonly grants: {
    readonly summary: (key: {
      resource: string;
      issuer: string;
    }) => Promise<McpGrantSummary | undefined>;
    /** Deletes the grant. It comes back only when this process holds the key that encrypted it. */
    readonly remove: (key: {
      resource: string;
      issuer: string;
    }) => Promise<
      | { readonly deleted: false }
      | { readonly deleted: true; readonly grant?: RemovedGrant }
    >;
  };
  readonly revoke: (
    server: OperatorOAuthServer,
    discovery: McpDiscoveryResult,
    grant: RemovedGrant & { readonly refreshToken: string },
  ) => Promise<RevocationOutcome>;
  /**
   * The issuer of each `mcpOAuth.clients` entry and the redirect URI the
   * operator registers for it; no URI when `WEB_ORIGIN` cannot serve one.
   */
  readonly configuredClients: () => ReadonlyArray<{
    readonly issuer: string;
    readonly redirectUri?: string;
  }>;
  /** The lines the operator types, read after the URL is shown. */
  readonly lines: AsyncIterable<string>;
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
};

const USAGE =
  'Usage: mcp <login <server>|status [<server>]|disconnect <server>>';

function usage(err: (line: string) => void): number {
  err(USAGE);

  return 2;
}

function findServer(
  servers: ReadonlyArray<OperatorOAuthServer>,
  serverId: string,
): OperatorOAuthServer | undefined {
  return servers.find((server) => server.serverId === serverId);
}

const notFound = (serverId: string) =>
  `No operator server named ${serverId} has oauth on.`;

/** The server that `argv` names as its one argument, or the exit code that ends the command. */
function requireServer(
  argv: ReadonlyArray<string>,
  deps: McpCommandDependencies,
): { readonly server: OperatorOAuthServer } | { readonly exit: number } {
  const serverId = argv[1];

  if (argv.length !== 2 || serverId === undefined) {
    return { exit: usage(deps.err) };
  }

  const server = findServer(deps.servers(), serverId);

  if (server === undefined) {
    deps.err(notFound(serverId));

    return { exit: 1 };
  }

  return { server };
}

async function firstLine(
  lines: AsyncIterable<string>,
): Promise<string | undefined> {
  for await (const line of lines) {
    if (line.trim() !== '') return line;
  }

  return undefined;
}

/** The scope that the URL requests, with the tokens that only a server challenge added. */
function scopeLine(
  scope: InstallationLogin['offer']['scope'],
): string | undefined {
  if (scope === undefined) return undefined;

  return scope.added === ''
    ? `Requested scope: ${scope.requested}`
    : `Requested scope: ${scope.requested} (added by the server's last challenge: ${scope.added})`;
}

/** What the operator checks before opening the URL: who receives the token, and what it can do. */
function printOffer(
  deps: McpCommandDependencies,
  serverId: string,
  offer: InstallationLogin['offer'],
): void {
  deps.out(`Server: ${serverId}`);
  deps.out(`Resource origin (receives the token): ${offer.resourceOrigin}`);
  deps.out(`Issuer host: ${offer.issuerHost}`);

  const scope = scopeLine(offer.scope);

  if (scope !== undefined) deps.out(scope);

  if (offer.hostsDiffer) {
    deps.out(
      'WARNING: the resource host and the issuer host differ. Continue only if you expect this.',
    );
  }

  deps.out(
    `Open this URL in a browser and approve the login:\n${offer.authorizationUrl}`,
  );
  deps.out(
    'Then paste the completion value that the callback page shows, and press Enter.',
  );
}

async function runLogin(
  argv: ReadonlyArray<string>,
  deps: McpCommandDependencies,
) {
  const required = requireServer(argv, deps);

  if ('exit' in required) return required.exit;

  const { server } = required;
  const { serverId } = server;

  const login = await deps.startLogin(server, deps.digest(server));
  const { offer } = login;

  printOffer(deps, serverId, offer);

  const value = await firstLine(deps.lines);

  if (value === undefined) {
    deps.err('No completion value was received.');

    return 1;
  }

  await login.complete(value, () => {
    const current = findServer(deps.currentServers(), serverId);

    // A removed or edited entry is a changed definition, not a missing one.
    return current === undefined ? 'removed' : deps.digest(current);
  });

  deps.out(`Grant for ${serverId} stored.`);

  return 0;
}

function stateOf(summary: McpGrantSummary | undefined): string {
  if (summary === undefined) return 'not stored';

  if (!summary.keyConfigured) return 'key missing';

  return summary.status === 'needs_login' ? 'needs login' : 'active';
}

async function statusLine(
  deps: McpCommandDependencies,
  server: OperatorOAuthServer,
): Promise<string> {
  try {
    const discovery = await deps.discover(server);
    const summary = await deps.grants.summary(discovery);

    return [
      server.serverId,
      stateOf(summary),
      discovery.issuer,
      summary?.expiresAt?.toISOString() ?? '-',
    ].join('  ');
  } catch (error) {
    const reason =
      error instanceof McpOAuthError ? error.reason : 'request_failed';

    return `${server.serverId}  discovery failed (${reason})  -  -`;
  }
}

async function runStatus(
  argv: ReadonlyArray<string>,
  deps: McpCommandDependencies,
) {
  if (argv.length > 2) return usage(deps.err);

  const servers = deps
    .servers()
    .filter((server) => argv[1] === undefined || server.serverId === argv[1]);

  if (argv[1] !== undefined && servers.length === 0) {
    deps.err(notFound(argv[1]));

    return 1;
  }

  for (const server of servers) deps.out(await statusLine(deps, server));

  // A configured client is registered by hand, so the operator needs its URI.
  if (argv[1] === undefined) {
    for (const { issuer, redirectUri } of deps.configuredClients()) {
      deps.out(
        `Configured client for ${issuer}: register the redirect URI ${redirectUri ?? '(none: set WEB_ORIGIN to an https origin)'}`,
      );
    }
  }

  return 0;
}

async function runDisconnect(
  argv: ReadonlyArray<string>,
  deps: McpCommandDependencies,
) {
  const required = requireServer(argv, deps);

  if ('exit' in required) return required.exit;

  const { server } = required;
  const { serverId } = server;

  const discovery = await deps.discover(server);
  const removed = await deps.grants.remove(discovery);

  if (!removed.deleted) {
    deps.out(`Grant for ${serverId} not stored.`);

    return 0;
  }

  deps.out(`Grant for ${serverId} deleted.`);

  const { grant } = removed;

  if (grant?.refreshToken === undefined) {
    deps.out(
      grant === undefined
        ? 'Revocation was not attempted: the key that encrypted it is not configured.'
        : 'Revocation was not attempted: the grant has no refresh token.',
    );

    return 0;
  }

  const revocation = await deps.revoke(server, discovery, {
    ...grant,
    refreshToken: grant.refreshToken,
  });

  if (revocation === 'confirmed') deps.out('Revocation confirmed.');

  if (revocation === 'not_listed') {
    deps.out('The authorization server lists no revocation endpoint.');
  }

  if (revocation === 'failed') deps.out('Revocation not confirmed.');

  return revocation === 'failed' ? 1 : 0;
}

/** Only a closed reason reaches the operator, never an SDK message or a body. */
export async function runMcpCommand(
  argv: ReadonlyArray<string>,
  deps: McpCommandDependencies,
): Promise<number> {
  try {
    switch (argv[0]) {
      case 'login':
        return await runLogin(argv, deps);
      case 'status':
        return await runStatus(argv, deps);
      case 'disconnect':
        return await runDisconnect(argv, deps);
      default:
        return usage(deps.err);
    }
  } catch (error: unknown) {
    deps.err(
      error instanceof McpOAuthError ? error.message : 'mcp command failed',
    );

    return 1;
  }
}
