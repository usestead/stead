import type { WebFetchFailure } from '../../web/web-adapters';

const FALLBACK_WAIT_MS = 60_000;
const MAX_WAIT_MS = 15 * 60_000;

// GitHub's primary limit resets within the hour; a larger header is not honored.
const MAX_HEADER_WAIT_MS = 60 * 60_000;

/** What a failed request means for its credential. */
export type GithubFailureReason = 'rate_limit' | 'credential';

type CredentialState = {
  blockedUntil: number;
  /** The last wait that came from the 60 s rule, doubled on each repeat. */
  fallbackWaitMs: number;
};

/**
 * Per-credential rate limit waits, kept in memory by one process (D6). A
 * process learns a limit from its own failed request, so another process can
 * send one request before it learns the same limit.
 */
export class GithubBackoff {
  private readonly states = new Map<string, CredentialState>();

  constructor(private readonly now: () => number = Date.now) {}

  /** The time before which no request may use the credential, if one is set. */
  blockedUntil(credentialKey: string): number | undefined {
    const blockedUntil = this.states.get(credentialKey)?.blockedUntil;

    return blockedUntil !== undefined && blockedUntil > this.now()
      ? blockedUntil
      : undefined;
  }

  /** Forgets every wait; for tests that share the process-wide instance. */
  reset(): void {
    this.states.clear();
  }

  /**
   * A successful request ends the run of repeated rate limits. A success that
   * lands while a wait is active was sent before the limit, so it keeps the wait.
   */
  succeed(credentialKey: string): void {
    if (this.blockedUntil(credentialKey) !== undefined) return;

    this.states.delete(credentialKey);
  }

  /** Records a failed request and names the reason it implies, if any. */
  observe(
    credentialKey: string,
    failure: WebFetchFailure,
  ): GithubFailureReason | undefined {
    if (failure.httpStatus === 401) return 'credential';

    if (!isRateLimit(failure)) return undefined;

    const state = this.states.get(credentialKey) ?? {
      blockedUntil: 0,
      fallbackWaitMs: 0,
    };

    const headerWaitMs = this.headerWaitMs(failure);

    // Failures inside an active wait belong to the same limit: double once.
    // A first fallback still starts inside a shorter header wait.
    if (headerWaitMs === undefined) {
      if (state.fallbackWaitMs === 0) state.fallbackWaitMs = FALLBACK_WAIT_MS;
      else if (state.blockedUntil <= this.now()) {
        state.fallbackWaitMs = Math.min(state.fallbackWaitMs * 2, MAX_WAIT_MS);
      }
    }

    state.blockedUntil = Math.max(
      state.blockedUntil,
      this.now() + (headerWaitMs ?? state.fallbackWaitMs),
    );

    this.states.set(credentialKey, state);

    return 'rate_limit';
  }

  /** `retry-after`, else the primary reset when the quota is spent (zero once it has passed). */
  private headerWaitMs(failure: WebFetchFailure): number | undefined {
    const { retryAfter, remaining, reset } = failure.rateLimit ?? {};

    const seconds =
      retryAfter === undefined ? undefined : nonNegativeSeconds(retryAfter);

    if (seconds !== undefined) {
      return Math.min(seconds * 1000, MAX_HEADER_WAIT_MS);
    }

    if (remaining !== '0' || reset === undefined) return undefined;

    const resetAt = positiveNumber(reset);

    if (resetAt === undefined) return undefined;

    const wait = resetAt * 1000 - this.now();

    return Math.min(Math.max(wait, 0), MAX_HEADER_WAIT_MS);
  }
}

/** GitHub's wording for a secondary limit, which a `403` may carry alone. */
const SECONDARY_LIMIT_MESSAGE = /\bsecondary rate limit/i;

/**
 * A `429`, or a `403` with `retry-after`, no quota left, or a body that names a
 * secondary limit. Any other `403` is a refusal, not a limit.
 */
export function isRateLimit(failure: WebFetchFailure): boolean {
  if (failure.httpStatus === 429) return true;

  return (
    failure.httpStatus === 403 &&
    (failure.rateLimit?.retryAfter !== undefined ||
      failure.rateLimit?.remaining === '0' ||
      SECONDARY_LIMIT_MESSAGE.test(failure.body ?? ''))
  );
}

/** RFC 9110 delay-seconds: a non-negative integer, so `0` means no wait. */
function nonNegativeSeconds(value: string): number | undefined {
  return /^\d+$/u.test(value.trim()) ? Number(value) : undefined;
}

function positiveNumber(value: string): number | undefined {
  const parsed = Number(value);

  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

/** The one backoff every GitHub request of this process shares. */
export const githubBackoff = new GithubBackoff();
