import { describe, expect, it, vi } from 'vitest';

import { configuredCredentials } from '../instance-config/configured-credentials';
import { BUILT_IN_DEFAULTS } from '../instance-config/stead-config-defaults';
import { fakeCodexJwt } from '../testing/codex-test-tokens';
import { createGrantRepositoryFake } from '../testing/in-memory-grant-repository';
import { DEFAULT_CREDENTIAL_REFRESH_OPTIONS } from './credential-refresh-options';
import { parseCredentialKeys } from './credential-keys';
import { CredentialResolver } from './credential-resolver';
import {
  sealPayload,
  type CodexLoginSecret,
} from './storage/credential-cipher';

function asRepository<D>(double: D): never {
  // SAFETY: the double implements the repository methods the resolver calls.
  // eslint-disable-next-line typescript/no-unsafe-type-assertion
  return double as never;
}

describe('CredentialResolver', () => {
  it('protects the tokens of a Codex refresh answer before they are used', async () => {
    const ring = parseCredentialKeys([Buffer.alloc(32, 7).toString('base64')]);
    const repository = createGrantRepositoryFake();

    const stored: CodexLoginSecret = {
      accessToken: 'stored-access-token-0000',
      refreshToken: 'stored-refresh-token-000',
      idToken: fakeCodexJwt({
        'https://api.openai.com/auth': { chatgpt_account_id: 'acct-stored' },
      }),
      accountId: 'acct-stored',
    };

    const binding = {
      id: 'codex-row',
      ownerUserId: null,
      name: 'codex',
      service: 'openai-codex',
      kind: 'oauth',
    } as const;

    repository.rows.set('codex-row', {
      ...binding,
      ...sealPayload(ring, binding, stored),
      resource: null,
      issuer: null,
      grantGeneration: null,
      status: 'active',
      version: 1,
      expiresAt: new Date(repository.clock - 1000),
      accountLabel: null,
      refreshOwner: null,
      refreshLeaseUntil: null,
      exchangeVersion: null,
      exchangeStartedAt: null,
      createdAt: new Date(repository.clock),
      updatedAt: new Date(repository.clock),
    });

    const access = fakeCodexJwt({
      exp: Math.floor(Date.now() / 1000) + 3600,
    });

    const config = { ...BUILT_IN_DEFAULTS };

    const resolver = new CredentialResolver(
      { config },
      ring,
      asRepository(
        Object.assign(repository, {
          findInstallationByName: () =>
            Promise.resolve(repository.rows.get('codex-row')),
        }),
      ),
      {
        ...DEFAULT_CREDENTIAL_REFRESH_OPTIONS,
        fetch: vi.fn(() =>
          Promise.resolve(Response.json({ access_token: access })),
        ),
      },
    );

    await expect(
      resolver.resolve('codex', 'openai-codex'),
    ).resolves.toStrictEqual({
      kind: 'openai-codex',
      version: 2,
      accessToken: access,
      accountId: 'acct-stored',
    });
    expect(configuredCredentials(config)).toContain(access);
  });
});
