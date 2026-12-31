import { describe, expect, it } from 'vitest';

import type { WebFetchFailure } from './web-adapters';
import { RateLimitBackoff } from './rate-limit-backoff';

const KEY = 'installation';
const T0 = 1_000_000_000_000;

function failure(
  httpStatus: number,
  rateLimit: WebFetchFailure['rateLimit'] = {},
): WebFetchFailure {
  return {
    type: 'http_status',
    message: `The server answered HTTP ${httpStatus}.`,
    httpStatus,
    rateLimit,
  };
}

function setup() {
  const clock = { now: T0 };
  const backoff = new RateLimitBackoff(() => clock.now);

  return { clock, backoff };
}

describe('RateLimitBackoff', () => {
  it('waits until retry-after', () => {
    const { backoff } = setup();

    expect(backoff.observe(KEY, failure(403, { retryAfter: '120' }))).toBe(
      'rate_limit',
    );
    expect(backoff.blockedUntil(KEY)).toBe(T0 + 120_000);
  });

  it('prefers retry-after over the primary reset', () => {
    const { backoff } = setup();

    backoff.observe(
      KEY,
      failure(429, {
        retryAfter: '30',
        remaining: '0',
        reset: String(T0 / 1000 + 3000),
      }),
    );

    expect(backoff.blockedUntil(KEY)).toBe(T0 + 30_000);
  });

  it('waits until x-ratelimit-reset when the quota is spent', () => {
    const { backoff } = setup();

    backoff.observe(
      KEY,
      failure(403, { remaining: '0', reset: String(T0 / 1000 + 600) }),
    );

    expect(backoff.blockedUntil(KEY)).toBe(T0 + 600_000);
  });

  it('waits nothing for a primary reset that has passed', () => {
    const { backoff } = setup();

    expect(
      backoff.observe(KEY, failure(403, { remaining: '0', reset: '123' })),
    ).toBe('rate_limit');
    expect(backoff.blockedUntil(KEY)).toBeUndefined();
  });

  it('waits 60 s for a secondary limit with quota left, not until the primary reset', () => {
    const { backoff } = setup();

    backoff.observe(
      KEY,
      failure(429, { remaining: '4000', reset: String(T0 / 1000 + 3000) }),
    );

    expect(backoff.blockedUntil(KEY)).toBe(T0 + 60_000);
  });

  it('waits 60 s for a bare 429', () => {
    const { backoff } = setup();

    backoff.observe(KEY, failure(429));

    expect(backoff.blockedUntil(KEY)).toBe(T0 + 60_000);
  });

  it('doubles each repeat up to 15 min, and a success starts over', () => {
    const { clock, backoff } = setup();
    const waits: Array<number> = [];

    for (let i = 0; i < 7; i += 1) {
      backoff.observe(KEY, failure(429));
      const until = backoff.blockedUntil(KEY);
      waits.push((until ?? 0) - clock.now);
      clock.now = until ?? clock.now;
    }

    expect(waits).toEqual([
      60_000, 120_000, 240_000, 480_000, 900_000, 900_000, 900_000,
    ]);

    backoff.succeed(KEY);
    backoff.observe(KEY, failure(429));

    expect(backoff.blockedUntil(KEY)).toBe(clock.now + 60_000);
  });

  it('keeps a wait to the end of its time and keeps credentials apart', () => {
    const { clock, backoff } = setup();

    backoff.observe(KEY, failure(429));

    expect(backoff.blockedUntil('other')).toBeUndefined();
    clock.now = T0 + 59_999;
    expect(backoff.blockedUntil(KEY)).toBe(T0 + 60_000);
    clock.now = T0 + 60_000;
    expect(backoff.blockedUntil(KEY)).toBeUndefined();
  });

  it('starts no wait for a plain 403 or another status', () => {
    const { backoff } = setup();

    expect(
      backoff.observe(
        KEY,
        failure(403, { remaining: '4999', reset: String(T0 / 1000 + 3000) }),
      ),
    ).toBeUndefined();
    expect(backoff.observe(KEY, failure(500))).toBeUndefined();
    expect(backoff.blockedUntil(KEY)).toBeUndefined();
  });

  it('records a 401 as a credential failure with no wait', () => {
    const { backoff } = setup();

    expect(backoff.observe(KEY, failure(401))).toBe('credential');
    expect(backoff.blockedUntil(KEY)).toBeUndefined();
  });
  it('keeps an active wait when an earlier request succeeds late', () => {
    const { backoff } = setup();

    backoff.observe(KEY, failure(429, { retryAfter: '600' }));
    backoff.succeed(KEY);

    expect(backoff.blockedUntil(KEY)).toBe(T0 + 600_000);
  });

  it('ends the run of limits on a success after the wait', () => {
    const { clock, backoff } = setup();

    backoff.observe(KEY, failure(429));
    clock.now += 60_000;
    backoff.succeed(KEY);
    backoff.observe(KEY, failure(429));

    expect(backoff.blockedUntil(KEY)).toBe(clock.now + 60_000);
  });

  it('doubles once for parallel failures of one limit', () => {
    const { backoff } = setup();

    backoff.observe(KEY, failure(429));
    backoff.observe(KEY, failure(429));
    backoff.observe(KEY, failure(429));

    expect(backoff.blockedUntil(KEY)).toBe(T0 + 60_000);
  });
  it('waits 60 s for a 403 whose body names a secondary limit', () => {
    const { backoff } = setup();

    const refusal: WebFetchFailure = {
      ...failure(403),
      body: '{"message":"You have exceeded a secondary rate limit."}',
    };

    expect(backoff.observe(KEY, refusal)).toBe('rate_limit');
    expect(backoff.blockedUntil(KEY)).toBe(T0 + 60_000);
  });

  it('starts the 60 s fallback for a secondary limit inside a shorter header wait', () => {
    const { backoff } = setup();

    backoff.observe(KEY, failure(429, { retryAfter: '1' }));
    backoff.observe(KEY, failure(429));

    expect(backoff.blockedUntil(KEY)).toBe(T0 + 60_000);
  });

  it('waits nothing for retry-after 0, not the 60 s fallback', () => {
    const { backoff } = setup();

    expect(backoff.observe(KEY, failure(429, { retryAfter: '0' }))).toBe(
      'rate_limit',
    );
    expect(backoff.blockedUntil(KEY)).toBeUndefined();
  });

  it('starts no wait for a 403 whose body names no limit', () => {
    const { backoff } = setup();

    const refusal: WebFetchFailure = {
      ...failure(403),
      body: '{"message":"Resource not accessible by integration"}',
    };

    expect(backoff.observe(KEY, refusal)).toBeUndefined();
    expect(backoff.blockedUntil(KEY)).toBeUndefined();
  });
});
