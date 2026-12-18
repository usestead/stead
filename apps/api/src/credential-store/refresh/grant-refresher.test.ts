import { Logger } from '@nestjs/common';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  GRANT_ISSUER,
  GRANT_RESOURCE,
  grantRing,
  grantSecret,
  seedGrant,
} from '../../testing/mcp-grant-fixtures';
import {
  createGrantRepositoryFake,
  GrantRepositoryFake,
} from '../../testing/in-memory-grant-repository';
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
  sealPayload,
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

async function seeded(
  expiresIn = 60_000,
  repository: GrantRepositoryFake = createGrantRepositoryFake(),
) {
  const row = await seedGrant(
    repository,
    grantSecret(),
    new Date(repository.clock + expiresIn),
  );

  return { repository, row, secrets: grantSecret() };
}

/** Rejects the first writes of a replacement and notes when each attempt began. */
class FailingWrites extends GrantRepositoryFake {
  readonly attempts: Array<number> = [];

  constructor(
    private readonly failures: number,
    private readonly onFailure: () => void,
  ) {
    super();
  }

  override replacePayload(
    input: Parameters<GrantRepositoryFake['replacePayload']>[0],
  ) {
    this.attempts.push(performance.now());

    if (this.attempts.length > this.failures)
      return super.replacePayload(input);
    this.onFailure();

    return Promise.reject(new Error('db down'));
  }
}

const REPLACEMENT_TOKEN = 'access-token-NEW0000000000';

/**
 * The first write commits but its acknowledgment is lost; a peer then
 * refreshes the committed version and stores `peer`.
 */
class LostWriteThenPeer extends GrantRepositoryFake {
  private peerWrote = false;

  constructor(private readonly peer: McpGrantSecret) {
    super();
    this.lostAcknowledgments = 1;
  }

  override async replacePayload(
    input: Parameters<GrantRepositoryFake['replacePayload']>[0],
  ) {
    const first = super.replacePayload(input);

    if (this.peerWrote) return first;

    this.peerWrote = true;
    await first.catch(() => undefined);
    const committed = this.rows.get(input.id)!;

    await super.replacePayload({
      id: input.id,
      expectedVersion: committed.version,
      ...sealPayload(grantRing, committed, this.peer),
      expiresAt: null,
      accountLabel: null,
    });

    return first;
  }
}

/** Pins `Date.now()`; the test moves it by hand. */
function pinnedClock() {
  const base = Date.now();
  let now = base;
  vi.spyOn(Date, 'now').mockImplementation(() => now);

  return {
    base,
    set(value: number) {
      now = value;
    },
  };
}

describe('GrantRefresher', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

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
      [secrets, secrets],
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
      [secrets],
    );
    expect(repository.rows.get(row.id)?.status).toBe('needs_login');
  });

  it('names the newer row as a holder when a later refresh kept the refresh token of a lost write', async () => {
    const peer = grantSecret({
      accessToken: 'access-token-PEER00000000000',
      refreshToken: 'refresh-token-NEWNEWNEWNEW',
    });

    const { repository, row, secrets } = await seeded(
      60_000,
      new LostWriteThenPeer(peer),
    );

    const discard = vi.fn();

    const refresher = refresherOver(
      repository,
      vi.fn().mockResolvedValue(refreshed(REPLACEMENT_TOKEN)),
      { discard },
    );

    await expect(
      refresher.refreshSingleFlight({ name: 'g', row, secrets }),
    ).resolves.toBe(peer.accessToken);
    expect(discard).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ accessToken: REPLACEMENT_TOKEN }),
      [secrets, peer],
    );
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

  it('starts a new flight once the previous one settled', async () => {
    const { repository, row, secrets } = await seeded();

    const refresher = refresherOver(
      repository,
      vi.fn().mockResolvedValue(refreshed(REPLACEMENT_TOKEN)),
    );

    await refresher.refreshSingleFlight({ name: 'g', row, secrets });
    const stored = repository.rows.get(row.id)!;

    const sealed = sealPayload(
      grantRing,
      stored,
      grantSecret({ accessToken: 'access-token-PEER00000000000' }),
    );

    await repository.replacePayload({
      id: row.id,
      expectedVersion: stored.version,
      ...sealed,
      expiresAt: new Date(repository.clock + 3_600_000),
      accountLabel: null,
    });

    // The same caller row names the same flight key: only a settled flight lets a fresh read through.
    await expect(
      refresher.refreshSingleFlight({ name: 'g', row, secrets }),
    ).resolves.toBe('access-token-PEER00000000000');
  });

  it('keeps the stored token while a peer holds the lease, without a send or an abandonment mark', async () => {
    const { repository, row, secrets } = await seeded(3_600_000);
    repository.markExchangeStarted = () => Promise.resolve(false);
    const abandoned = vi.spyOn(repository, 'markAbandonedExchangeNeedsLogin');
    const exchange = vi.fn();
    const refresher = refresherOver(repository, exchange);

    await expect(
      refresher.refreshSingleFlight({ name: 'g', row, secrets }),
    ).resolves.toBe(secrets.accessToken);

    expect(exchange).not.toHaveBeenCalled();
    expect(abandoned).not.toHaveBeenCalled();
  });

  it('stops waiting once the wait time has exactly elapsed', async () => {
    const { repository, row, secrets } = await seeded(3_600_000);
    const clock = pinnedClock();

    const takeLease = vi.fn(() => {
      clock.set(clock.base + OPTIONS.waitMs);

      return Promise.resolve(undefined);
    });

    repository.takeRefreshLease = takeLease;
    const refresher = refresherOver(repository, vi.fn());

    await expect(
      refresher.refreshSingleFlight({ name: 'g', row, secrets }),
    ).resolves.toBe(secrets.accessToken);
    expect(takeLease).toHaveBeenCalledOnce();
  });

  it('treats a stored token that expires this very moment as expired', async () => {
    const { repository, row, secrets } = await seeded();
    const clock = pinnedClock();

    repository.rows.set(row.id, {
      ...repository.rows.get(row.id)!,
      expiresAt: new Date(clock.base),
    });

    const refresher = refresherOver(
      repository,
      vi.fn().mockResolvedValue({ outcome: 'not_sent' }),
    );

    await expect(
      refresher.refreshSingleFlight({ name: 'g', row, secrets }),
    ).rejects.toBeInstanceOf(CredentialRefreshUnavailableError);
  });

  it('refreshes a newer row that expires exactly at the margin', async () => {
    const { repository, row, secrets } = await seeded();
    const clock = pinnedClock();

    await repository.replacePayload({
      id: row.id,
      expectedVersion: row.version,
      keyId: row.keyId,
      payloadFormat: row.payloadFormat,
      payload: row.payload,
      expiresAt: new Date(clock.base + OPTIONS.expiryMarginMs),
      accountLabel: null,
    });

    const exchange = vi.fn().mockResolvedValue(refreshed(REPLACEMENT_TOKEN));
    const refresher = refresherOver(repository, exchange);

    await expect(
      refresher.refreshSingleFlight({ name: 'g', row, secrets }),
    ).resolves.toBe(REPLACEMENT_TOKEN);
    expect(exchange).toHaveBeenCalledOnce();
  });

  it('gives up after following newer rows three times', async () => {
    const { repository, row, secrets } = await seeded();
    repository.takeRefreshLease = () => Promise.resolve(undefined);
    let peers = 0;

    // Every read finds that a peer stored another nearly expired token.
    repository.findById = async (id) => {
      const current = repository.rows.get(id);

      if (peers >= 4 || !current) return current;
      peers += 1;

      await repository.replacePayload({
        id,
        expectedVersion: current.version,
        keyId: current.keyId,
        payloadFormat: current.payloadFormat,
        payload: current.payload,
        expiresAt: new Date(repository.clock + 1000),
        accountLabel: null,
      });

      return repository.rows.get(id);
    };

    const exchange = vi.fn();
    const refresher = refresherOver(repository, exchange);

    await expect(
      refresher.refreshSingleFlight({ name: 'g', row, secrets }),
    ).rejects.toBeInstanceOf(CredentialRefreshUnavailableError);

    expect(peers).toBe(4);
    expect(exchange).not.toHaveBeenCalled();
  });

  describe('the lease renewal', () => {
    it('renews the lease while the exchange runs and stops afterwards', async () => {
      const { repository, row, secrets } = await seeded();
      const renew = vi.spyOn(repository, 'renewRefreshLease');

      const exchange = vi.fn(async () => {
        await sleep(60);

        return refreshed(REPLACEMENT_TOKEN);
      });

      const refresher = refresherOver(repository, exchange, {
        options: { ...OPTIONS, renewMs: 10 },
      });

      await refresher.refreshSingleFlight({ name: 'g', row, secrets });

      expect(renew).toHaveBeenCalledWith({
        id: row.id,
        version: row.version,
        owner: 'process-a',
        leaseMs: OPTIONS.leaseMs,
      });

      const settled = renew.mock.calls.length;
      await sleep(50);
      expect(renew).toHaveBeenCalledTimes(settled);
    });

    it('carries on when a renewal fails', async () => {
      const { repository, row, secrets } = await seeded();

      const renew = vi
        .spyOn(repository, 'renewRefreshLease')
        .mockRejectedValue(new Error('db down'));

      const refresher = refresherOver(
        repository,
        vi.fn(async () => {
          await sleep(40);

          return refreshed(REPLACEMENT_TOKEN);
        }),
        { options: { ...OPTIONS, renewMs: 10 } },
      );

      await expect(
        refresher.refreshSingleFlight({ name: 'g', row, secrets }),
      ).resolves.toBe(REPLACEMENT_TOKEN);
      expect(renew).toHaveBeenCalled();
    });
  });

  describe('the log', () => {
    it.each([
      [
        'a permanent answer',
        { outcome: 'permanent', reason: 'invalid_grant' } as const,
        ['Credential g refresh permanent (invalid_grant)'],
      ],
      [
        'an unknown answer',
        { outcome: 'unknown' } as const,
        ['Credential g refresh unknown'],
      ],
      [
        'a refreshed answer',
        refreshed(REPLACEMENT_TOKEN),
        ['Credential g refresh refreshed', 'Credential g refresh refreshed'],
      ],
      [
        'answers that were not sent',
        { outcome: 'not_sent' } as const,
        Array.from(
          { length: 1 + OPTIONS.preSendRetries },
          () => 'Credential g refresh not_sent',
        ),
      ],
    ])('names %s', async (_name, outcome, expected) => {
      const { repository, row, secrets } = await seeded(3_600_000);
      const log = vi.spyOn(Logger.prototype, 'log').mockReturnValue(undefined);

      const refresher = refresherOver(
        repository,
        vi.fn().mockResolvedValue(outcome),
      );

      await refresher
        .refreshSingleFlight({ name: 'g', row, secrets })
        .catch(() => undefined);

      expect(log.mock.calls).toStrictEqual(expected.map((line) => [line]));
    });
  });

  it('uses the row a peer stored when the answer says permanent after the row moved', async () => {
    const { repository, row, secrets } = await seeded();

    const exchange = vi.fn(async () => {
      await repository.replacePayload({
        id: row.id,
        expectedVersion: row.version,
        keyId: row.keyId,
        payloadFormat: row.payloadFormat,
        payload: row.payload,
        expiresAt: new Date(repository.clock + 3_600_000),
        accountLabel: null,
      });

      return { outcome: 'permanent', reason: 'invalid_grant' } as const;
    });

    const refresher = refresherOver(repository, exchange);

    await expect(
      refresher.refreshSingleFlight({ name: 'g', row, secrets }),
    ).resolves.toBe(secrets.accessToken);
    expect(repository.rows.get(row.id)?.status).toBe('active');
  });

  describe('the write retries', () => {
    const WRITE_OPTIONS = { ...OPTIONS, writeRetryMs: 1000 };

    it('retries a failed write before the deadline', async () => {
      const clock = pinnedClock();

      const repository = new FailingWrites(2, () => {
        clock.set(clock.base + 995);
      });

      const { row, secrets } = await seeded(60_000, repository);

      const refresher = refresherOver(
        repository,
        vi.fn().mockResolvedValue(refreshed(REPLACEMENT_TOKEN)),
        { options: WRITE_OPTIONS },
      );

      await expect(
        refresher.refreshSingleFlight({ name: 'g', row, secrets }),
      ).resolves.toBe(REPLACEMENT_TOKEN);
      expect(repository.attempts).toHaveLength(3);
    });

    it('stops retrying exactly at the deadline', async () => {
      const clock = pinnedClock();

      const repository = new FailingWrites(1, () => {
        clock.set(clock.base + WRITE_OPTIONS.writeRetryMs);
      });

      const { row, secrets } = await seeded(60_000, repository);

      const refresher = refresherOver(
        repository,
        vi.fn().mockResolvedValue(refreshed(REPLACEMENT_TOKEN)),
        { options: WRITE_OPTIONS },
      );

      await expect(
        refresher.refreshSingleFlight({ name: 'g', row, secrets }),
      ).rejects.toStrictEqual(new CredentialUnusableError('g', 'needs_login'));
      expect(repository.attempts).toHaveLength(1);
    });

    it('waits 100 ms between writes while the deadline is far', async () => {
      pinnedClock();

      const repository = new FailingWrites(1, () => undefined);

      const { row, secrets } = await seeded(60_000, repository);

      const refresher = refresherOver(
        repository,
        vi.fn().mockResolvedValue(refreshed(REPLACEMENT_TOKEN)),
        { options: WRITE_OPTIONS },
      );

      await refresher.refreshSingleFlight({ name: 'g', row, secrets });

      const gap = repository.attempts[1] - repository.attempts[0];
      expect(gap).toBeGreaterThanOrEqual(90);
      expect(gap).toBeLessThan(500);
    });

    it('waits only the time left when the deadline is near', async () => {
      const clock = pinnedClock();

      const repository = new FailingWrites(1, () => {
        clock.set(clock.base + WRITE_OPTIONS.writeRetryMs - 1);
      });

      const { row, secrets } = await seeded(60_000, repository);

      const refresher = refresherOver(
        repository,
        vi.fn().mockResolvedValue(refreshed(REPLACEMENT_TOKEN)),
        { options: WRITE_OPTIONS },
      );

      await refresher.refreshSingleFlight({ name: 'g', row, secrets });
      expect(repository.attempts[1] - repository.attempts[0]).toBeLessThan(80);
    });
  });

  it('discards an answer that repeats the stored token when no write could be shown to land', async () => {
    const { repository, row, secrets } = await seeded();
    const discard = vi.fn();
    repository.replacePayload = () => Promise.reject(new Error('db down'));

    const refresher = refresherOver(
      repository,
      vi.fn().mockResolvedValue(refreshed(secrets.accessToken)),
      { discard },
    );

    await expect(
      refresher.refreshSingleFlight({ name: 'g', row, secrets }),
    ).rejects.toStrictEqual(new CredentialUnusableError('g', 'needs_login'));
    expect(discard).toHaveBeenCalledOnce();
  });

  describe('a newer row that cannot be opened after the write matched no row', () => {
    async function afterPeerMovedRow(opened: () => never) {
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

        return refreshed(REPLACEMENT_TOKEN);
      });

      const refresher = refresherOver(repository, exchange, {
        discard,
        openCurrent: (_name, current) => {
          if (current.version > row.version) return opened();

          return {
            expiresAt: current.expiresAt,
            secrets: openMcpGrant(grantRing, current, current),
          };
        },
      });

      const outcome = refresher.refreshSingleFlight({
        name: 'g',
        row,
        secrets,
      });

      return { outcome, discard };
    }

    it('discards the answer when the row is unusable', async () => {
      const { outcome, discard } = await afterPeerMovedRow(() => {
        throw new CredentialUnusableError('g', 'needs_login');
      });

      await expect(outcome).rejects.toStrictEqual(
        new CredentialUnusableError('g', 'needs_login'),
      );
      expect(discard).toHaveBeenCalledOnce();
    });

    it('rethrows any other failure without discarding', async () => {
      const { outcome, discard } = await afterPeerMovedRow(() => {
        throw new Error('boom');
      });

      await expect(outcome).rejects.toThrow('boom');
      expect(discard).not.toHaveBeenCalled();
    });
  });

  it('discards the answer when the read after a write that matched no row fails', async () => {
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
      repository.findById = () => Promise.reject(new Error('db down'));

      return refreshed(REPLACEMENT_TOKEN);
    });

    const refresher = refresherOver(repository, exchange, { discard });

    await expect(
      refresher.refreshSingleFlight({ name: 'g', row, secrets }),
    ).rejects.toBeInstanceOf(CredentialStoreError);
    expect(discard).toHaveBeenCalledOnce();
    expect(discard).toHaveBeenCalledWith(
      expect.objectContaining({ accessToken: REPLACEMENT_TOKEN }),
      [secrets],
    );
  });
});
