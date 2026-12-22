import {
  OAuthError,
  RegistrationRejectedError,
} from '@modelcontextprotocol/client';
import { describe, expect, it } from 'vitest';
import { ZodError } from 'zod';

import { McpRegistrationBusyError } from '../../credential-store/storage/mcp-client-registrations';
import { McpEgressError, McpNotSentError } from '../egress/mcp-fetch';
import {
  McpOAuthError,
  mapOAuthFailure,
  type McpOAuthReason,
} from './oauth-failure';

const MESSAGES: ReadonlyArray<readonly [McpOAuthReason, string]> = [
  ['insecure_url', 'An OAuth request must use https.'],
  ['address_refused', 'Address admission refused the OAuth request.'],
  ['unresolved', 'The authorization server host could not be resolved.'],
  ['redirect_refused', 'The authorization server answered with a redirect.'],
  ['timeout', 'The authorization server did not answer in time.'],
  [
    'registration_rejected',
    'The authorization server rejected the registration.',
  ],
  [
    'registration_busy',
    'Another registration for this authorization server is in progress; try again.',
  ],
  ['invalid_response', 'The authorization server sent an invalid answer.'],
  [
    'invalid_client',
    'The authorization server rejected the client; log in again.',
  ],
  ['invalid_grant', 'The authorization server rejected the grant.'],
  ['server_error', 'The authorization server reported an error.'],
  ['request_rejected', 'The authorization server rejected the request.'],
  ['request_failed', 'The OAuth request failed.'],
  [
    'no_client',
    'No client is available for this authorization server; configure one in mcpOAuth.clients.',
  ],
  [
    'issuer_unverifiable',
    'The authorization server sends authorization and token requests to different origins and does not advertise iss, so a registered client could be used against another server; configure a client for this issuer in mcpOAuth.clients.',
  ],
  [
    'configured_redirect_mismatch',
    'The configured client lists another redirect URI than the one of its issuer.',
  ],
  [
    'redirect_uri_insecure',
    'The redirect URI must use https; set WEB_ORIGIN to an https origin.',
  ],
];

describe('McpOAuthError', () => {
  it.each(MESSAGES)('carries the fixed message of %s', (reason, message) => {
    const error = new McpOAuthError(reason);

    expect(error.reason).toBe(reason);
    expect(error.message).toBe(message);
    expect(error.name).toBe('McpOAuthError');
  });

  it('appends guidance after the fixed message', () => {
    expect(
      new McpOAuthError('configured_redirect_mismatch', 'Register X.').message,
    ).toBe(
      'The configured client lists another redirect URI than the one of its issuer. Register X.',
    );
  });
});

describe('mapOAuthFailure', () => {
  it('keeps the reason of an McpOAuthError', () => {
    expect(mapOAuthFailure(new McpOAuthError('no_client'))).toBe('no_client');
  });

  it('keeps the code of an egress failure', () => {
    expect(mapOAuthFailure(new McpEgressError('address_refused'))).toBe(
      'address_refused',
    );
  });

  it('maps a not-sent wrapper by its cause', () => {
    expect(
      mapOAuthFailure(
        new McpNotSentError(new DOMException('slow', 'TimeoutError')),
      ),
    ).toBe('timeout');
    expect(mapOAuthFailure(new McpNotSentError(new Error('other')))).toBe(
      'request_failed',
    );
  });

  it('maps a busy registration lock', () => {
    expect(mapOAuthFailure(new McpRegistrationBusyError())).toBe(
      'registration_busy',
    );
  });

  it('maps a rejected registration', () => {
    expect(
      mapOAuthFailure(
        new RegistrationRejectedError({
          status: 400,
          body: 'x',
          submittedMetadata: { redirect_uris: [] },
        }),
      ),
    ).toBe('registration_rejected');
  });

  it.each([
    ['invalid_client', 'invalid_client'],
    ['invalid_grant', 'invalid_grant'],
    ['server_error', 'server_error'],
    ['temporarily_unavailable', 'server_error'],
    ['access_denied', 'request_rejected'],
  ])('maps the OAuth code %s to %s', (code, reason) => {
    expect(mapOAuthFailure(new OAuthError(code, 'x'))).toBe(reason);
  });

  it('maps a schema failure', () => {
    expect(mapOAuthFailure(new ZodError([]))).toBe('invalid_response');
  });

  it.each(['TimeoutError', 'AbortError'])('maps %s to timeout', (name) => {
    expect(mapOAuthFailure(new DOMException('late', name))).toBe('timeout');
  });

  it('maps anything else to request_failed', () => {
    expect(mapOAuthFailure(new Error('boom'))).toBe('request_failed');
    expect(mapOAuthFailure('timeout')).toBe('request_failed');
  });
});

describe('McpOAuthError for discovery reasons', () => {
  it.each<[McpOAuthReason, string]>([
    [
      'response_too_large',
      'The authorization server sent an oversized answer.',
    ],
    ['discovery_failed', 'The server publishes no usable OAuth metadata.'],
    [
      'login_not_found',
      'No login of this session matches the callback; sign in and select Connect again.',
    ],
    [
      'resource_mismatch',
      'The protected resource metadata does not cover the server URL.',
    ],
    [
      'issuer_mismatch',
      'The authorization server metadata names another issuer.',
    ],
    [
      'pkce_unsupported',
      'The authorization server does not support PKCE S256.',
    ],
  ])('names %s in its message', (reason, message) => {
    const error = new McpOAuthError(reason);

    expect(error.reason).toBe(reason);
    expect(error.message).toBe(message);
    expect(error.name).toBe('McpOAuthError');
  });
});
