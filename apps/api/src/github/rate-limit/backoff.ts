import { RateLimitBackoff } from '../../web/rate-limit-backoff';

/** The one backoff every GitHub request of this process shares. */
export const githubBackoff = new RateLimitBackoff();
