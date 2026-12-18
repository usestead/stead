import type { McpClientRegistrations } from '../../credential-store/mcp-client-registrations';
import {
  McpGrantStore,
  type McpGrantStoreRepository,
} from '../../credential-store/mcp-grant-store';
import type { CredentialKeyRing } from '../../credential-store/credential-keys';
import type { CredentialRefreshOptions } from '../../credential-store/credential-refresh-options';
import {
  configuredCredentials,
  protectStoredValue,
} from '../../instance-config/configured-credentials';
import type { SteadConfig } from '../../instance-config/stead-config';
import { resolveHost } from '../../web/execute';
import { operatorOAuthServers } from '../operations/command-environment';
import { clientCredentialsOf } from './client-credentials';
import { mcpGrantRefresh } from './grant-refresh-hooks';
import {
  createOperatorConnector,
  type McpOAuthConnector,
} from './operator-connector';
import { McpRefreshFetches } from './refresh-fetches';
import type { McpEgressSource } from '../egress/mcp-fetch';

export type OperatorOAuthStorage = {
  readonly repository: McpGrantStoreRepository;
  readonly ring: CredentialKeyRing;
  readonly options: CredentialRefreshOptions;
  readonly registrations: Pick<McpClientRegistrations, 'find'>;
};

/**
 * The OAuth side of the shared operator runtime, or `undefined` when no
 * operator server has `oauth` on: such an installation reads no grant.
 */
export function createOperatorOAuthConnector(
  config: SteadConfig,
  storage: OperatorOAuthStorage,
): McpOAuthConnector | undefined {
  if (operatorOAuthServers(config).length === 0) return undefined;

  const protect = (value: string) => protectStoredValue(config, value);

  const fetches = new McpRefreshFetches({
    privateHosts: config.mcpOAuth.privateHosts,
    resolve: resolveHost,
    deadlineMs: storage.options.exchangeTimeoutMs,
  });

  // One store per source: its refreshes and revocations use that entry's admission.
  const access = (source: McpEgressSource) =>
    new McpGrantStore({
      repository: storage.repository,
      ring: storage.ring,
      options: storage.options,
      protect,
      ...mcpGrantRefresh({
        fetches,
        source,
        client: (grant) =>
          clientCredentialsOf(
            storage.registrations,
            config.mcpOAuth.clients,
            grant,
            grant.tokenEndpointAuthMethod,
          ),
        protect,
      }),
    });

  return createOperatorConnector({
    access,
    fetches,
    privateHosts: config.mcpOAuth.privateHosts,
    protectedValues: () => configuredCredentials(config),
    resolve: resolveHost,
  });
}
