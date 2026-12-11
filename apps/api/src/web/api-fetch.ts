import { fetch as undiciFetch } from 'undici';

import type { PermissionDecision } from '../db/schema';
import type { WebAdapterIo } from './adapters/contract';
import type { AdmitAddress } from './admission';
import { resolveHost } from './execute';
import { createWebFetchSession } from './transport/http-client';

const SAME_ORIGIN: PermissionDecision = {
  policyId: 'api-fetch',
  decision: 'allow',
  reason: 'matched_allow',
  reference: null,
};

const OFF_ORIGIN: PermissionDecision = {
  policyId: 'api-fetch',
  decision: 'reject',
  reason: 'explicit_reject',
  reference: null,
};

const OFF_ORIGIN_FAILURE = {
  type: 'permission_denied',
  message: 'An API request may reach only its own API origin.',
} as const;

export type ApiFetch = {
  readonly fetch: WebAdapterIo['fetch'];
  /** Releases the deadline and the per-request agents. */
  readonly dispose: () => void;
};

/**
 * A fetch session for a request that no `read` call authored, such as a
 * monitor poll to one fixed API origin. It keeps the transport's address
 * pinning, redirect budget, and deadline, and reaches only `origin`: a request
 * or a redirect to any other origin is refused before it leaves. Each resolved
 * address is still judged by `admitAddress`, the `read` group's address
 * rejects, as for any `read` request.
 */
export function createApiFetch(options: {
  readonly origin: string;
  readonly userAgent: string;
  readonly admitAddress: AdmitAddress;
  readonly signal?: AbortSignal;
  readonly deadlineMs?: number;
}): ApiFetch {
  const { origin } = new URL(options.origin);
  const sameOrigin = (url: string) => URL.parse(url)?.origin === origin;

  const session = createWebFetchSession(options, {
    fetch: undiciFetch,
    admit: (_kind, url) => (sameOrigin(url) ? SAME_ORIGIN : OFF_ORIGIN),
    admitAddress: options.admitAddress,
    resolve: resolveHost,
  });

  return {
    fetch: (url, init) =>
      sameOrigin(url)
        ? session.fetch(url, init)
        : Promise.resolve(OFF_ORIGIN_FAILURE),
    dispose: session.dispose,
  };
}
