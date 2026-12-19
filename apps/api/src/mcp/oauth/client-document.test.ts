import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import {
  buildClientDocument,
  clientDocumentUrl,
  isUsableRedirectOrigin,
  issuerRedirectUri,
  redirectUriFor,
} from './client-document';

describe('the client document', () => {
  it('names itself as the client id and lists the callback only', () => {
    expect(buildClientDocument('https://stead.example')).toStrictEqual({
      client_id: 'https://stead.example/oauth/mcp/client.json',
      client_name: 'Stead',
      redirect_uris: ['https://stead.example/oauth/mcp/callback'],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
      application_type: 'web',
    });
  });

  it('builds the URLs from the origin only', () => {
    expect(clientDocumentUrl('http://localhost:3000')).toBe(
      'http://localhost:3000/oauth/mcp/client.json',
    );
    expect(redirectUriFor('http://localhost:3000')).toBe(
      'http://localhost:3000/oauth/mcp/callback',
    );
  });

  it('gives each exact issuer its own callback segment', () => {
    // base64url, no padding, of SHA-256("https://auth.example/tenant").
    const segment = createHash('sha256')
      .update('https://auth.example/tenant')
      .digest('base64')
      .replaceAll('+', '-')
      .replaceAll('/', '_')
      .replace(/=+$/u, '');

    expect(
      issuerRedirectUri('https://stead.example', 'https://auth.example/tenant'),
    ).toBe(`https://stead.example/oauth/mcp/callback/${segment}`);
    expect(segment).toMatch(/^[\w-]{43}$/u);
    expect(
      issuerRedirectUri(
        'https://stead.example',
        'https://auth.example/tenant/',
      ),
    ).not.toBe(
      issuerRedirectUri('https://stead.example', 'https://auth.example/tenant'),
    );
  });

  it.each([
    ['https://stead.example', true],
    ['http://localhost:3000', true],
    ['http://127.0.0.1:3000', true],
    ['http://[::1]:3000', true],
    ['http://stead.lan', false],
    ['http://localhost.evil.example', false],
    ['ftp://localhost', false],
    ['not a url', false],
  ])('%s is usable: %s', (origin, usable) => {
    expect(isUsableRedirectOrigin(origin)).toBe(usable);
  });
});
