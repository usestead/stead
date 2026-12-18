import { describe, expect, it } from 'vitest';

import { parseCredentialKeys } from '../../credential-store/credential-keys';
import { definitionDigest } from './definition-digest';
import { McpOAuthError } from './oauth-failure';

const KEY_A = Buffer.alloc(32, 1).toString('base64');
const KEY_B = Buffer.alloc(32, 2).toString('base64');

const server = {
  serverId: 'docs',
  transport: 'streamable-http',
  url: 'https://mcp.example/mcp',
  oauth: {},
};

describe('definitionDigest', () => {
  const ring = parseCredentialKeys([KEY_A]);

  it('is stable for one definition', () => {
    expect(definitionDigest(ring, server)).toBe(
      definitionDigest(ring, { ...server }),
    );
    expect(definitionDigest(ring, server)).toMatch(/^[0-9a-f]{64}$/);
  });

  it.each([
    ['server id', { ...server, serverId: 'other' }],
    ['transport', { ...server, transport: 'http' }],
    ['url', { ...server, url: 'https://mcp.example/other' }],
    ['scope', { ...server, oauth: { scope: 'read' } }],
    [
      'authorization server',
      { ...server, oauth: { authorizationServer: 'https://a.example' } },
    ],
  ])('changes with the %s', (_name, changed) => {
    expect(definitionDigest(ring, changed)).not.toBe(
      definitionDigest(ring, server),
    );
  });

  it('does not confuse an absent scope with an empty one', () => {
    expect(
      definitionDigest(ring, { ...server, oauth: { scope: '' } }),
    ).not.toBe(definitionDigest(ring, server));
  });

  it('changes with the first key and ignores later keys', () => {
    expect(definitionDigest(parseCredentialKeys([KEY_B]), server)).not.toBe(
      definitionDigest(ring, server),
    );

    expect(definitionDigest(parseCredentialKeys([KEY_A, KEY_B]), server)).toBe(
      definitionDigest(ring, server),
    );
  });

  it('is not the digest of the plain text', () => {
    expect(definitionDigest(ring, server)).not.toContain('mcp.example');
  });

  it('fails without a key', () => {
    expect(() => definitionDigest(parseCredentialKeys([]), server)).toThrow(
      McpOAuthError,
    );
  });
});
