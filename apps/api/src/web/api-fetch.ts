import { fetch as undiciFetch } from 'undici';

import type { PermissionDecision } from '../db/schema';
import type { WebAdapterIo } from './adapters/contract';
import { resolveHost } from './execute';
import { createWebFetchSession } from './transport/http-client';

const ALLOWED: PermissionDecision = {
  policyId: 'api-fetch',
  decision: 'allow',
  reason: 'matched_allow',
  reference: null,
};

export type ApiFetch = {
  readonly fetch: WebAdapterIo['fetch'];
  /** Releases the deadline and the per-request agents. */
  readonly dispose: () => void;
};

/**
 * A fetch session for a request that no `read` call authored, such as a
 * monitor poll to one fixed API origin. It keeps the transport's address
 * pinning, redirect budget, and deadline. The caller owns authorization: it
 * checks the permission policy before it asks for this fetch, so no derived
 * locator or address is judged here.
 */
export function createApiFetch(options: {
  readonly userAgent: string;
  readonly signal?: AbortSignal;
  readonly deadlineMs?: number;
}): ApiFetch {
  const session = createWebFetchSession(options, {
    fetch: undiciFetch,
    admit: () => ALLOWED,
    admitAddress: () => true,
    resolve: resolveHost,
  });

  return { fetch: session.fetch, dispose: session.dispose };
}
