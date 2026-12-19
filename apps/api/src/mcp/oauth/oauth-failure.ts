import {
  OAuthError,
  RegistrationRejectedError,
} from '@modelcontextprotocol/client';
import { ZodError } from 'zod';

import { McpRegistrationBusyError } from '../../credential-store/mcp-client-registrations';
import { McpEgressError, McpNotSentError } from '../egress/mcp-fetch';

/**
 * The closed set of reasons an OAuth registration or exchange fails. A reason
 * carries no URL, host, response body, or SDK message: the SDK puts
 * `Raw body:` into its messages, so no message of an SDK error may travel.
 */
export type McpOAuthReason =
  | 'insecure_url'
  | 'address_refused'
  | 'unresolved'
  | 'redirect_refused'
  | 'timeout'
  | 'registration_rejected'
  | 'registration_busy'
  | 'invalid_response'
  | 'response_too_large'
  | 'discovery_failed'
  | 'resource_mismatch'
  | 'issuer_mismatch'
  | 'pkce_unsupported'
  | 'authorization_url_invalid'
  | 'callback_invalid'
  | 'callback_too_large'
  | 'duplicate_iss'
  | 'iss_required'
  | 'login_expired'
  | 'login_not_found'
  | 'login_completed'
  | 'state_mismatch'
  | 'server_changed'
  | 'key_missing'
  | 'store_conflict'
  | 'invalid_client'
  | 'invalid_grant'
  | 'server_error'
  | 'request_rejected'
  | 'request_failed'
  | 'no_client'
  | 'issuer_unverifiable'
  | 'configured_redirect_mismatch'
  | 'redirect_uri_insecure';

const MESSAGES: Readonly<Record<McpOAuthReason, string>> = {
  insecure_url: 'An OAuth request must use https.',
  address_refused: 'Address admission refused the OAuth request.',
  unresolved: 'The authorization server host could not be resolved.',
  redirect_refused: 'The authorization server answered with a redirect.',
  timeout: 'The authorization server did not answer in time.',
  registration_rejected: 'The authorization server rejected the registration.',
  registration_busy:
    'Another registration for this authorization server is in progress; try again.',
  invalid_response: 'The authorization server sent an invalid answer.',
  response_too_large: 'The authorization server sent an oversized answer.',
  discovery_failed: 'The server publishes no usable OAuth metadata.',
  resource_mismatch:
    'The protected resource metadata does not cover the server URL.',
  issuer_mismatch: 'The authorization server metadata names another issuer.',
  pkce_unsupported: 'The authorization server does not support PKCE S256.',
  authorization_url_invalid:
    'The authorization URL is too long or holds a control character.',
  callback_invalid: 'The completion value is not valid.',
  callback_too_large: 'The completion value is too large.',
  duplicate_iss: 'The callback holds more than one iss.',
  iss_required: 'The authorization server requires an iss in the callback.',
  login_expired: 'The login expired; start it again.',
  login_not_found:
    'No login of this session matches the callback; sign in and select Connect again.',
  login_completed: 'This login already received a completion value.',
  state_mismatch: 'The completion value belongs to another login.',
  server_changed: 'The server definition changed during the login.',
  key_missing: 'No credential encryption key is configured.',
  store_conflict: 'The stored grant changed during the login; log in again.',
  invalid_client: 'The authorization server rejected the client; log in again.',
  invalid_grant: 'The authorization server rejected the grant.',
  server_error: 'The authorization server reported an error.',
  request_rejected: 'The authorization server rejected the request.',
  request_failed: 'The OAuth request failed.',
  no_client:
    'No client is available for this authorization server; configure one in mcpOAuth.clients.',
  issuer_unverifiable:
    'The authorization server sends authorization and token requests to different origins and does not advertise iss, so a registered client could be used against another server; configure a client for this issuer in mcpOAuth.clients.',
  configured_redirect_mismatch:
    'The configured client lists another redirect URI than the one of its issuer.',
  redirect_uri_insecure:
    'The redirect URI must use https; set WEB_ORIGIN to an https origin.',
};

export class McpOAuthError extends Error {
  /** `guidance` is operator text that holds no secret, such as a redirect URI. */
  constructor(
    readonly reason: McpOAuthReason,
    guidance?: string,
  ) {
    super(
      guidance === undefined
        ? MESSAGES[reason]
        : `${MESSAGES[reason]} ${guidance}`,
    );
    this.name = 'McpOAuthError';
  }
}

const TIMEOUT_NAMES = new Set(['TimeoutError', 'AbortError']);

function isTimeout(error: unknown): boolean {
  return error instanceof Error && TIMEOUT_NAMES.has(error.name);
}

function oauthReason(code: string): McpOAuthReason {
  switch (code) {
    case 'invalid_client':
      return 'invalid_client';
    case 'invalid_grant':
      return 'invalid_grant';
    case 'server_error':
    case 'temporarily_unavailable':
      return 'server_error';
    default:
      return 'request_rejected';
  }
}

/** Maps any error of a registration or exchange to a closed reason. */
export function mapOAuthFailure(error: unknown): McpOAuthReason {
  if (error instanceof McpOAuthError) return error.reason;

  if (error instanceof McpNotSentError) return mapOAuthFailure(error.cause);

  if (error instanceof McpEgressError) return error.code;

  if (error instanceof McpRegistrationBusyError) return 'registration_busy';

  if (error instanceof RegistrationRejectedError)
    return 'registration_rejected';

  if (error instanceof OAuthError) return oauthReason(String(error.code));

  if (error instanceof ZodError) return 'invalid_response';

  return isTimeout(error) ? 'timeout' : 'request_failed';
}
