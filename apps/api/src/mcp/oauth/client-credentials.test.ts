import { describe, expect, it } from 'vitest';

import type { McpClientRegistration } from '../../credential-store/mcp-client-registrations';
import type { SteadConfig } from '../../instance-config/stead-config';
import { clientCredentialsOf } from './client-credentials';

type Clients = SteadConfig['mcpOAuth']['clients'];

const ISSUER = 'https://auth.example';
const GRANT = { issuer: ISSUER, clientId: 'client-1' };

const registration = (
  overrides: Partial<McpClientRegistration> = {},
): McpClientRegistration => ({
  id: 'registration-1',
  version: 1,
  clientId: 'client-1',
  redirectUri: 'https://stead.example/oauth/mcp/callback',
  tokenEndpointAuthMethod: 'client_secret_basic',
  ...overrides,
});

const registrations = (found: McpClientRegistration | undefined) => ({
  find: () => Promise.resolve(found),
});

describe('clientCredentialsOf', () => {
  it('takes the secret of the configured client of this issuer, not of another issuer with the same id', async () => {
    const clients: Clients = [
      {
        issuer: 'https://other.example',
        clientId: 'client-1',
        clientSecret: 'other-secret',
        tokenEndpointAuthMethod: 'client_secret_basic',
      },
      {
        issuer: ISSUER,
        clientId: 'client-1',
        clientSecret: 'configured-secret',
        tokenEndpointAuthMethod: 'client_secret_basic',
      },
    ];

    await expect(
      clientCredentialsOf(
        registrations(undefined),
        clients,
        GRANT,
        'client_secret_basic',
      ),
    ).resolves.toStrictEqual({
      clientId: 'client-1',
      tokenEndpointAuthMethod: 'client_secret_basic',
      clientSecret: 'configured-secret',
    });
  });

  it('matches the configured issuer exactly: another spelling gives no secret', async () => {
    const clients: Clients = [
      {
        issuer: `${ISSUER}/`,
        clientId: 'client-1',
        clientSecret: 'configured-secret',
        tokenEndpointAuthMethod: 'client_secret_basic',
      },
    ];

    await expect(
      clientCredentialsOf(
        registrations(undefined),
        clients,
        GRANT,
        'client_secret_basic',
      ),
    ).resolves.toStrictEqual({
      clientId: 'client-1',
      tokenEndpointAuthMethod: 'client_secret_basic',
    });
  });

  it('takes the secret of the stored registration when it names the same client', async () => {
    await expect(
      clientCredentialsOf(
        registrations(registration({ clientSecret: 'stored-secret' })),
        [],
        GRANT,
        'client_secret_post',
      ),
    ).resolves.toStrictEqual({
      clientId: 'client-1',
      tokenEndpointAuthMethod: 'client_secret_post',
      clientSecret: 'stored-secret',
    });
  });

  it('carries no secret key for a registration of a replaced client', async () => {
    await expect(
      clientCredentialsOf(
        registrations(
          registration({ clientId: 'client-2', clientSecret: 'stored-secret' }),
        ),
        [],
        GRANT,
        'none',
      ),
    ).resolves.toStrictEqual({
      clientId: 'client-1',
      tokenEndpointAuthMethod: 'none',
    });
  });

  it('carries no secret key when nothing holds one', async () => {
    await expect(
      clientCredentialsOf(registrations(undefined), [], GRANT, 'none'),
    ).resolves.toStrictEqual({
      clientId: 'client-1',
      tokenEndpointAuthMethod: 'none',
    });
  });
});
