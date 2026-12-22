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

import type { OwnerMcpBindings } from '../../credential-store/mcp-grants';
import type { WorkspaceConnectorDeps } from '../workspace/workspace-oauth-connector';

export type OperatorOAuthStorage = {
  readonly repository: McpGrantStoreRepository;
  readonly ring: CredentialKeyRing;
  readonly options: CredentialRefreshOptions;
  readonly registrations: Pick<McpClientRegistrations, 'find'>;
};

/** The grant stores of one installation, each reading one holder's grants. */
function grantAccess(
  config: SteadConfig,
  storage: OperatorOAuthStorage,
  fetches: McpRefreshFetches,
) {
  const protect = (value: string) => protectStoredValue(config, value);

  // One store per source: its refreshes and revocations use that entry's admission.
  return (source: McpEgressSource, holder?: string) =>
    new McpGrantStore({
      repository: storage.repository,
      ring: storage.ring,
      options: storage.options,
      ...(holder !== undefined && { holder }),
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
}

function refreshFetches(
  config: SteadConfig,
  storage: OperatorOAuthStorage,
): McpRefreshFetches {
  return new McpRefreshFetches({
    privateHosts: config.mcpOAuth.privateHosts,
    resolve: resolveHost,
    deadlineMs: storage.options.exchangeTimeoutMs,
  });
}

/**
 * How the Workspace client sets reach owner grants and bindings: each owner's
 * grants on that owner's lane, refreshed as a Workspace source (D2, D3).
 */
export function createWorkspaceOAuthDeps(
  config: SteadConfig,
  storage: OperatorOAuthStorage,
  bindings: Pick<OwnerMcpBindings, 'ofEntry'>,
): WorkspaceConnectorDeps {
  const fetches = refreshFetches(config, storage);
  const access = grantAccess(config, storage, fetches);

  return {
    ring: storage.ring,
    access: (ownerUserId) => access({ kind: 'workspace' }, ownerUserId),
    bindings,
    operatorServerIds: () => Object.keys(config.mcpServers),
    privateHosts: config.mcpOAuth.privateHosts,
    resolve: resolveHost,
    protectedValues: () => configuredCredentials(config),
    dispose: () => fetches.dispose(),
  };
}

/**
 * The OAuth side of the shared operator runtime, or `undefined` when no
 * operator server has `oauth` on: such an installation reads no grant.
 */
export function createOperatorOAuthConnector(
  config: SteadConfig,
  storage: OperatorOAuthStorage,
): McpOAuthConnector | undefined {
  if (operatorOAuthServers(config).length === 0) return undefined;

  const fetches = refreshFetches(config, storage);
  const access = grantAccess(config, storage, fetches);

  return createOperatorConnector({
    access,
    fetches,
    privateHosts: config.mcpOAuth.privateHosts,
    protectedValues: () => configuredCredentials(config),
    resolve: resolveHost,
  });
}
