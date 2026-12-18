import type { McpClientRegistrations } from '../../credential-store/mcp-client-registrations';
import type { McpGrantStore } from '../../credential-store/mcp-grant-store';
import { DEFAULT_CREDENTIAL_REFRESH_OPTIONS } from '../../credential-store/credential-refresh-options';
import {
  configuredCredentials,
  protectStoredValue,
} from '../../instance-config/configured-credentials';
import type { SteadConfig } from '../../instance-config/stead-config';
import { resolveHost } from '../../web/execute';
import { clientCredentialsOf } from './client-credentials';
import { McpGrantAccess } from './grant-access';
import {
  createOperatorConnector,
  type McpOAuthConnector,
} from './operator-connector';
import { McpRefreshFetches } from './refresh-fetches';

/**
 * The OAuth side of the shared operator runtime, or `undefined` when no
 * operator server has `oauth` on: such an installation reads no grant.
 */
export function createOperatorOAuthConnector(
  config: SteadConfig,
  store: McpGrantStore,
  registrations: McpClientRegistrations,
): McpOAuthConnector | undefined {
  const hasOAuthServer = Object.values(config.mcpServers).some(
    (server) => server.type !== 'stdio' && server.oauth !== undefined,
  );

  if (!hasOAuthServer) return undefined;

  const fetches = new McpRefreshFetches({
    privateHosts: config.mcpOAuth.privateHosts,
    resolve: resolveHost,
    deadlineMs: DEFAULT_CREDENTIAL_REFRESH_OPTIONS.exchangeTimeoutMs,
  });

  return createOperatorConnector({
    access: new McpGrantAccess({
      store,
      fetches,
      client: (grant) =>
        clientCredentialsOf(
          registrations,
          config.mcpOAuth.clients,
          grant,
          grant.tokenEndpointAuthMethod,
        ),
      protect: (value) => protectStoredValue(config, value),
    }),
    dispose: () => fetches.dispose(),
    privateHosts: config.mcpOAuth.privateHosts,
    protectedValues: () => configuredCredentials(config),
    resolve: resolveHost,
  });
}
