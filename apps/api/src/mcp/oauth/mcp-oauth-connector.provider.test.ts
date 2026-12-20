import { describe, expect, it } from 'vitest';

import { DEFAULT_CREDENTIAL_REFRESH_OPTIONS } from '../../credential-store/credential-refresh-options';
import { createGrantRepositoryFake } from '../../testing/in-memory-grant-repository';
import {
  GRANT_ISSUER,
  GRANT_RESOURCE,
  grantRing,
  grantSecret,
  seedGrant,
  seedOwnerGrant,
} from '../../testing/mcp-grant-fixtures';
import { configuredCredentials } from '../../instance-config/configured-credentials';
import { BUILT_IN_DEFAULTS } from '../../instance-config/stead-config-defaults';
import type { SteadConfig } from '../../instance-config/stead-config';
import {
  createOperatorOAuthConnector,
  createWorkspaceOAuthDeps,
} from './mcp-oauth-connector.provider';

const storage = {
  repository: createGrantRepositoryFake(),
  ring: grantRing,
  options: DEFAULT_CREDENTIAL_REFRESH_OPTIONS,
  registrations: { find: () => Promise.resolve(undefined) },
};

function configWith(mcpServers: SteadConfig['mcpServers']): SteadConfig {
  return { ...BUILT_IN_DEFAULTS, mcpServers };
}

describe('createOperatorOAuthConnector', () => {
  it('has no connector when no operator server has oauth on', () => {
    expect(
      createOperatorOAuthConnector(
        configWith({
          local: { type: 'stdio', command: 'x' },
          plain: { type: 'streamable-http', url: 'https://plain.example/mcp' },
        }),
        storage,
      ),
    ).toBeUndefined();
  });

  it('builds a connector that disposes cleanly when a server has oauth on', () => {
    const connector = createOperatorOAuthConnector(
      configWith({
        docs: {
          type: 'streamable-http',
          url: 'https://mcp.example/mcp',
          oauth: {},
        },
      }),
      storage,
    );

    expect(connector).toBeDefined();
    expect(() => connector?.dispose()).not.toThrow();
  });

  it('reads the grants of the configured store', async () => {
    const repository = createGrantRepositoryFake();
    const row = await seedGrant(repository);

    const connector = createOperatorOAuthConnector(
      configWith({
        docs: { type: 'streamable-http', url: GRANT_RESOURCE, oauth: {} },
      }),
      { ...storage, repository },
    );

    await expect(
      connector?.fingerprint(GRANT_RESOURCE, {
        serverId: 'docs',
        url: GRANT_RESOURCE,
        oauth: {},
      }),
    ).resolves.toBe(`${row.id}:1`);
  });
});

describe('createWorkspaceOAuthDeps', () => {
  const bindings = { ofEntry: () => Promise.resolve([]) };

  it('reads only the grants of the named owner, and protects their tokens', async () => {
    const repository = createGrantRepositoryFake();
    const config = configWith({});
    await seedGrant(repository);
    const owned = await seedOwnerGrant(repository, 'owner-a');

    const deps = createWorkspaceOAuthDeps(
      config,
      { ...storage, repository },
      bindings,
    );

    await expect(
      deps.access('owner-a').fingerprint(GRANT_RESOURCE),
    ).resolves.toBe(`${owned.id}:1`);
    await expect(
      deps.access('owner-b').fingerprint(GRANT_RESOURCE),
    ).resolves.toBe('');

    await deps
      .access('owner-a')
      .current({ resource: GRANT_RESOURCE, issuer: GRANT_ISSUER });
    expect(configuredCredentials(config)).toContain(grantSecret().accessToken);
    expect(() => deps.dispose?.()).not.toThrow();
  });

  it('names the operator server ids and the configured private hosts', () => {
    const config: SteadConfig = {
      ...configWith({
        docs: { type: 'streamable-http', url: GRANT_RESOURCE },
      }),
      mcpOAuth: {
        ...BUILT_IN_DEFAULTS.mcpOAuth,
        privateHosts: [{ host: 'keycloak.lan' }],
      },
    };

    const deps = createWorkspaceOAuthDeps(config, storage, bindings);

    expect(deps.operatorServerIds()).toEqual(['docs']);
    expect(deps.privateHosts).toEqual([{ host: 'keycloak.lan' }]);
    expect(deps.ring).toBe(grantRing);
  });
});
