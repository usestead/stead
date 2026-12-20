import { describe, expect, it } from 'vitest';

import { DEFAULT_CREDENTIAL_REFRESH_OPTIONS } from '../../credential-store/credential-refresh-options';
import { createGrantRepositoryFake } from '../../testing/in-memory-grant-repository';
import {
  GRANT_RESOURCE,
  grantRing,
  seedGrant,
} from '../../testing/mcp-grant-fixtures';
import { BUILT_IN_DEFAULTS } from '../../instance-config/stead-config-defaults';
import type { SteadConfig } from '../../instance-config/stead-config';
import { createOperatorOAuthConnector } from './mcp-oauth-connector.provider';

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
