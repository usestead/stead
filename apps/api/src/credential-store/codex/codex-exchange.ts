import type { GrantExchange } from '../refresh/grant-refresher';
import type { CredentialRefreshOptions } from '../credential-refresh-options';
import type { CodexLoginSecret } from '../storage/credential-cipher';
import { codexTokenClaims, refreshCodexToken } from './codex-oauth';
import type { CodexRefreshResult } from './codex-oauth';

type Refreshed = Extract<CodexRefreshResult, { readonly outcome: 'refreshed' }>;

/** Protects the received secrets, then reads the claims that the replacement row needs. */
function replacement(
  protect: (value: string) => void,
  stored: CodexLoginSecret,
  received: Refreshed,
): GrantExchange<CodexLoginSecret> {
  protect(received.accessToken);

  if (received.refreshToken !== null) protect(received.refreshToken);

  if (received.idToken !== null) protect(received.idToken);

  let claims: ReturnType<typeof codexTokenClaims>;

  try {
    claims = codexTokenClaims(
      received.accessToken,
      received.idToken ?? stored.idToken,
    );
  } catch {
    return { outcome: 'permanent', reason: 'invalid_token_claims' };
  }

  const secret: CodexLoginSecret = {
    accessToken: received.accessToken,
    refreshToken: received.refreshToken ?? stored.refreshToken,
    idToken: received.idToken ?? stored.idToken,
    accountId: claims.accountId ?? stored.accountId,
  };

  protect(secret.accountId);

  return {
    outcome: 'refreshed',
    secret,
    expiresAt: claims.expiresAt,
    accountLabel: claims.accountLabel,
  };
}

/** The Codex exchange of the grant refresher: one request to the ChatGPT token endpoint. */
export function codexExchange(deps: {
  readonly protect: (value: string) => void;
  readonly options: CredentialRefreshOptions;
}) {
  return async (
    _row: { readonly id: string },
    stored: CodexLoginSecret,
  ): Promise<GrantExchange<CodexLoginSecret>> => {
    const result = await refreshCodexToken(
      {
        issuer: deps.options.issuer,
        timeoutMs: deps.options.exchangeTimeoutMs,
        fetch: deps.options.fetch ?? fetch,
      },
      stored.refreshToken,
    );

    return result.outcome === 'refreshed'
      ? replacement(deps.protect, stored, result)
      : result;
  };
}
