import { describe, expect, it, vi } from 'vitest';

import {
  GRANT_ISSUER,
  GRANT_RESOURCE,
  grantRing,
  grantSecret,
  seedGrant,
} from '../../testing/mcp-grant-fixtures';
import { createGrantRepositoryFake } from '../../testing/in-memory-grant-repository';
import {
  CredentialRefreshUnavailableError,
  CredentialStoreError,
  CredentialUnusableError,
  DEFAULT_CREDENTIAL_REFRESH_OPTIONS,
} from '../credential-refresh-options';
import { GrantRefresher, type GrantExchange } from './grant-refresher';
import { canonicalGrantKey } from '../mcp-grant-key';
import {
  openMcpGrant,
  type McpGrantSecret,
} from '../storage/credential-cipher';

const OPTIONS = {
  ...DEFAULT_CREDENTIAL_REFRESH_OPTIONS,
  waitMs: 40,
  pollMs: 2,
  writeRetryMs: 40,
  preSendRetries: 2,
};

function refresherOver(
  repository: ReturnType<typeof createGrantRepositoryFake>,
  exchange: (secret: McpGrantSecret) => Promise<GrantExchange<McpGrantSecret>>,
  extra: Partial<
    ConstructorParameters<typeof GrantRefresher<McpGrantSecret, string>>[0]
  > = {},
  owner = 'process-a',
) {
  return new GrantRefresher<McpGrantSecret, string>({
    repository,
    options: OPTIONS,
    ring: grantRing,
    owner,
    openCurrent: (_name, row) => ({
      expiresAt: row.expiresAt,
      secrets: openMcpGrant(grantRing, row, row),
    }),
    exchange,
    result: (_saved, secret) => secret.accessToken,
    ...extra,
  });
}

function refreshed(
  accessToken: string,
  expiresAt: Date | null = null,
): GrantExchange<McpGrantSecret> {
  return {
    outcome: 'refreshed',
    secret: grantSecret({
      accessToken,
      refreshToken: 'refresh-token-NEWNEWNEWNEW',
    }),
    expiresAt,
    accountLabel: null,
  };
}

async function seeded(expiresIn = 60_000) {
  const repository = createGrantRepositoryFake();

  const row = await seedGrant(
    repository,
    grantSecret(),
    new Date(repository.clock + expiresIn),
  );

  return { repository, row, secrets: grantSecret() };
}

describe('GrantRefresher', () => {
  it('seals and stores a refreshed secret, keeping the generation', async () => {
    const { repository, row, secrets } = await seeded();

    const exchange = vi
      .fn()
      .mockResolvedValue(refreshed('access-token-NEW0000000000'));

    const refresher = refresherOver(repository, exchange);

    const token = await refresher.refreshSingleFlight({
      name: 'g',
      row,
      secrets,
    });

    expect(token).toBe('access-token-NEW0000000000');
    const stored = repository.rows.get(row.id);
    expect(stored?.version).toBe(row.version + 1);
    expect(stored?.grantGeneration).toBe(row.grantGeneration);
    expect(stored?.refreshOwner).toBeNull();
    expect(openMcpGrant(grantRing, stored!, stored!).accessToken).toBe(
      'access-token-NEW0000000000',
    );
  });

  it('shares one flight between concurrent callers of one process', async () => {
    const { repository, row, secrets } = await seeded();

    const exchange = vi
      .fn()
      .mockResolvedValue(refreshed('access-token-NEW0000000000'));

    const refresher = refresherOver(repository, exchange);

    const tokens = await Promise.all([
      refresher.refreshSingleFlight({ name: 'g', row, secrets }),
      refresher.refreshSingleFlight({ name: 'g', row, secrets }),
    ]);

    expect(tokens).toStrictEqual([
      'access-token-NEW0000000000',
      'access-token-NEW0000000000',
    ]);
    expect(exchange).toHaveBeenCalledTimes(1);
  });

  it('lets a second process wait for the first and reuse its token', async () => {
    const { repository, row, secrets } = await seeded();
    let release: () => void = () => undefined;

    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });

    const exchange = vi.fn(async () => {
      await gate;

      return refreshed(
        'access-token-NEW0000000000',
        new Date(repository.clock + 3_600_000),
      );
    });

    const peerExchange = vi.fn();
    const first = refresherOver(repository, exchange, {}, 'process-a');
    const second = refresherOver(repository, peerExchange, {}, 'process-b');

    const started = first.refreshSingleFlight({ name: 'g', row, secrets });
    await vi.waitFor(() => expect(exchange).toHaveBeenCalled());
    const waiting = second.refreshSingleFlight({ name: 'g', row, secrets });
    release();

    await expect(started).resolves.toBe('access-token-NEW0000000000');
    await expect(waiting).resolves.toBe('access-token-NEW0000000000');
    expect(peerExchange).not.toHaveBeenCalled();
  });

  it.each([
    ['permanent', { outcome: 'permanent', reason: 'invalid_grant' } as const],
    ['unknown', { outcome: 'unknown' } as const],
  ])(
    'needs a login after a %s outcome and never sends again',
    async (_name, outcome) => {
      const { repository, row, secrets } = await seeded();
      const exchange = vi.fn().mockResolvedValue(outcome);
      const refresher = refresherOver(repository, exchange);

      await expect(
        refresher.refreshSingleFlight({ name: 'g', row, secrets }),
      ).rejects.toStrictEqual(new CredentialUnusableError('g', 'needs_login'));

      expect(repository.rows.get(row.id)?.status).toBe('needs_login');
      expect(exchange).toHaveBeenCalledTimes(1);
    },
  );

  it('tries again only when nothing was sent, then falls back to a valid stored token', async () => {
    const { repository, row, secrets } = await seeded(3_600_000);
    const exchange = vi.fn().mockResolvedValue({ outcome: 'not_sent' });
    const refresher = refresherOver(repository, exchange);

    await expect(
      refresher.refreshSingleFlight({ name: 'g', row, secrets }),
    ).resolves.toBe(secrets.accessToken);

    expect(exchange).toHaveBeenCalledTimes(1 + OPTIONS.preSendRetries);
    expect(repository.rows.get(row.id)?.exchangeVersion).toBeNull();
    expect(repository.rows.get(row.id)?.refreshOwner).toBeNull();
  });

  it('is unavailable when nothing was sent and the stored token expired', async () => {
    const { repository, row, secrets } = await seeded(-1000);

    const refresher = refresherOver(
      repository,
      vi.fn().mockResolvedValue({ outcome: 'not_sent' }),
    );

    await expect(
      refresher.refreshSingleFlight({ name: 'g', row, secrets }),
    ).rejects.toBeInstanceOf(CredentialRefreshUnavailableError);
  });

  it('refuses a stored token that equals the rejected one when no exchange happened', async () => {
    const { repository, row, secrets } = await seeded(3_600_000);

    const refresher = refresherOver(
      repository,
      vi.fn().mockResolvedValue({ outcome: 'not_sent' }),
    );

    await expect(
      refresher.refreshSingleFlight({
        name: 'g',
        row,
        secrets,
        rejectedValue: secrets.accessToken,
      }),
    ).rejects.toBeInstanceOf(CredentialRefreshUnavailableError);
  });

  it('accepts an exchanged token equal to the rejected one', async () => {
    const { repository, row, secrets } = await seeded();

    const refresher = refresherOver(
      repository,
      vi.fn().mockResolvedValue(refreshed(secrets.accessToken)),
    );

    await expect(
      refresher.refreshSingleFlight({
        name: 'g',
        row,
        secrets,
        rejectedValue: secrets.accessToken,
      }),
    ).resolves.toBe(secrets.accessToken);
  });

  it('discards a refresh answer when the row was replaced during the exchange', async () => {
    const { repository, row, secrets } = await seeded();
    const discard = vi.fn();

    const exchange = vi.fn(async () => {
      await repository.replaceGrant({
        id: row.id,
        expectedVersion: row.version,
        keyId: row.keyId,
        payloadFormat: row.payloadFormat,
        payload: row.payload,
        expiresAt: new Date(repository.clock + 3_600_000),
      });

      return refreshed('access-token-LOST0000000000');
    });

    const refresher = refresherOver(repository, exchange, { discard });

    const token = await refresher.refreshSingleFlight({
      name: 'g',
      row,
      secrets,
    });

    expect(token).toBe(secrets.accessToken);
    expect(discard).toHaveBeenCalledWith(
      expect.objectContaining({ accessToken: 'access-token-LOST0000000000' }),
    );
    expect(repository.rows.get(row.id)?.grantGeneration).toBe(2);
  });

  it('discards the answer and reports a missing row when the grant was deleted', async () => {
    const { repository, row, secrets } = await seeded();
    const discard = vi.fn();

    const exchange = vi.fn(() => {
      repository.rows.delete(row.id);

      return Promise.resolve(refreshed('access-token-LOST0000000000'));
    });

    const refresher = refresherOver(repository, exchange, { discard });

    await expect(
      refresher.refreshSingleFlight({ name: 'g', row, secrets }),
    ).rejects.toStrictEqual(new CredentialUnusableError('g', 'not_stored'));

    expect(discard).toHaveBeenCalledTimes(1);
    expect(repository.rows.size).toBe(0);
  });

  describe('a replacement write whose acknowledgment was lost', () => {
    const NEW_TOKEN = 'access-token-NEW0000000000';

    it.each([
      ['the retry finds no row at the old version', 1],
      ['every write fails', Number.POSITIVE_INFINITY],
    ])('keeps the token that committed when %s', async (_name, lost) => {
      const { repository, row, secrets } = await seeded();
      const discard = vi.fn();
      repository.lostAcknowledgments = lost;

      const refresher = refresherOver(
        repository,
        vi.fn().mockResolvedValue(refreshed(NEW_TOKEN)),
        { discard },
      );

      await expect(
        refresher.refreshSingleFlight({ name: 'g', row, secrets }),
      ).resolves.toBe(NEW_TOKEN);
      expect(discard).not.toHaveBeenCalled();
      expect(repository.rows.get(row.id)?.status).toBe('active');
    });
  });

  it('discards the answer when database errors outlast the write retries', async () => {
    const { repository, row, secrets } = await seeded();
    const discard = vi.fn();
    repository.replacePayload = () => Promise.reject(new Error('db down'));

    const refresher = refresherOver(
      repository,
      vi.fn().mockResolvedValue(refreshed('access-token-NEW0000000000')),
      { discard },
    );

    await expect(
      refresher.refreshSingleFlight({ name: 'g', row, secrets }),
    ).rejects.toStrictEqual(new CredentialUnusableError('g', 'needs_login'));

    expect(discard).toHaveBeenCalledOnce();
    expect(discard).toHaveBeenCalledWith(
      expect.objectContaining({ accessToken: 'access-token-NEW0000000000' }),
    );
    expect(repository.rows.get(row.id)?.status).toBe('needs_login');
  });

  it('discards the answer when the database stays down for the check too', async () => {
    const { repository, row, secrets } = await seeded();
    const discard = vi.fn();
    repository.replacePayload = () => Promise.reject(new Error('db down'));
    repository.findById = () => Promise.reject(new Error('db down'));

    const refresher = refresherOver(
      repository,
      vi.fn().mockResolvedValue(refreshed('access-token-NEW0000000000')),
      { discard },
    );

    await expect(
      refresher.refreshSingleFlight({ name: 'g', row, secrets }),
    ).rejects.toStrictEqual(new CredentialUnusableError('g', 'needs_login'));

    expect(discard).toHaveBeenCalledOnce();
  });

  it('needs a login when no key can seal the answer', async () => {
    const { repository, row, secrets } = await seeded();
    const noKey = { ...grantRing, primary: null };

    const refresher = refresherOver(
      repository,
      vi.fn().mockResolvedValue(refreshed('access-token-NEW0000000000')),
      { ring: noKey },
    );

    await expect(
      refresher.refreshSingleFlight({ name: 'g', row, secrets }),
    ).rejects.toBeInstanceOf(CredentialUnusableError);
    expect(repository.rows.get(row.id)?.status).toBe('needs_login');
  });

  it('needs a login when a possibly sent exchange was abandoned', async () => {
    const { repository, row, secrets } = await seeded();
    const stored = repository.rows.get(row.id)!;

    repository.rows.set(row.id, {
      ...stored,
      refreshOwner: 'dead-process',
      refreshLeaseUntil: new Date(repository.clock - 1),
      exchangeVersion: stored.version,
      exchangeStartedAt: new Date(repository.clock - 200_000),
    });

    const exchange = vi.fn();
    const refresher = refresherOver(repository, exchange);

    await expect(
      refresher.refreshSingleFlight({ name: 'g', row, secrets }),
    ).rejects.toStrictEqual(new CredentialUnusableError('g', 'needs_login'));

    expect(exchange).not.toHaveBeenCalled();
    expect(repository.rows.get(row.id)?.status).toBe('needs_login');
  });

  it('wraps a store failure', async () => {
    const { repository, row, secrets } = await seeded();
    repository.takeRefreshLease = () => Promise.reject(new Error('db down'));
    const refresher = refresherOver(repository, vi.fn());

    await expect(
      refresher.refreshSingleFlight({ name: 'g', row, secrets }),
    ).rejects.toBeInstanceOf(CredentialStoreError);
  });

  it('refreshes again from a newer row that is about to expire', async () => {
    const { repository, row, secrets } = await seeded();

    const exchange = vi
      .fn()
      .mockResolvedValue(refreshed('access-token-SECOND000000000'));

    const refresher = refresherOver(repository, exchange);

    const key = canonicalGrantKey({
      resource: GRANT_RESOURCE,
      issuer: GRANT_ISSUER,
    });

    expect(key.issuer).toBe('https://auth.example/');

    await repository.replacePayload({
      id: row.id,
      expectedVersion: row.version,
      keyId: row.keyId,
      payloadFormat: row.payloadFormat,
      payload: row.payload,
      expiresAt: new Date(repository.clock + 1000),
      accountLabel: null,
    });

    // The caller holds the old version: a peer already stored a nearly expired token.
    const token = await refresher.refreshSingleFlight({
      name: 'g',
      row,
      secrets,
    });

    expect(token).toBe('access-token-SECOND000000000');
    expect(exchange).toHaveBeenCalledTimes(1);
  });

  it('uses a newer row that does not expire by the clock without refreshing', async () => {
    const { repository, row, secrets } = await seeded();
    const exchange = vi.fn();
    const refresher = refresherOver(repository, exchange);

    await repository.replacePayload({
      id: row.id,
      expectedVersion: row.version,
      keyId: row.keyId,
      payloadFormat: row.payloadFormat,
      payload: row.payload,
      expiresAt: null,
      accountLabel: null,
    });
    repository.takeRefreshLease = () => Promise.resolve(undefined);

    await expect(
      refresher.refreshSingleFlight({ name: 'g', row, secrets }),
    ).resolves.toBe(secrets.accessToken);
    expect(exchange).not.toHaveBeenCalled();
  });
});
