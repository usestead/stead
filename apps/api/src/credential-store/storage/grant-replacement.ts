import { sql } from 'drizzle-orm';

import { storedCredentials } from '../../db/schema';

export const CLEAR_REFRESH_STATE = {
  refreshOwner: null,
  refreshLeaseUntil: null,
  exchangeVersion: null,
  exchangeStartedAt: null,
} as const;

/** A login replaces the grant: a new generation, active again, no refresh in flight. */
export function grantReplacement(input: {
  readonly keyId: string;
  readonly payloadFormat: number;
  readonly payload: Buffer;
  readonly expiresAt: Date | null;
}) {
  return {
    keyId: input.keyId,
    payloadFormat: input.payloadFormat,
    payload: input.payload,
    expiresAt: input.expiresAt,
    status: 'active' as const,
    grantGeneration: sql`${storedCredentials.grantGeneration} + 1`,
    version: sql`${storedCredentials.version} + 1`,
    ...CLEAR_REFRESH_STATE,
    updatedAt: sql`now()`,
  };
}
