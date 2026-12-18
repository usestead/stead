import { describe, expect, it } from 'vitest';

import {
  buildClientDocument,
  clientDocumentUrl,
  isUsableRedirectOrigin,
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
