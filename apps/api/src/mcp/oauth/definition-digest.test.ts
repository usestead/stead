import { describe, expect, it } from 'vitest';

import { parseCredentialKeys } from '../../credential-store/credential-keys';
import {
  definitionDigest,
  definitionDigestMatches,
  keyedDefinitionDigest,
} from './definition-digest';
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

  describe('a stored digest and its key id', () => {
    const keyId = (value: string) =>
      parseCredentialKeys([value]).primary?.id ?? '';

    it('names the first key with a new digest', () => {
      const keyed = keyedDefinitionDigest(
        parseCredentialKeys([KEY_B, KEY_A]),
        server,
      );

      expect(keyed).toStrictEqual({
        digest: definitionDigest(parseCredentialKeys([KEY_B]), server),
        keyId: keyId(KEY_B),
      });
    });

    it('A rotation keeps a binding', () => {
      const stored = keyedDefinitionDigest(ring, server);

      expect(
        definitionDigestMatches(
          parseCredentialKeys([KEY_B, KEY_A]),
          server,
          stored,
        ),
      ).toBe(true);
    });

    it('A removed digest key voids a binding', () => {
      const stored = keyedDefinitionDigest(ring, server);

      expect(
        definitionDigestMatches(parseCredentialKeys([KEY_B]), server, stored),
      ).toBe(false);
    });

    it('does not match a changed definition or a forged digest', () => {
      const stored = keyedDefinitionDigest(ring, server);

      expect(
        definitionDigestMatches(
          ring,
          { ...server, url: 'https://mcp.example/other' },
          stored,
        ),
      ).toBe(false);
      expect(
        definitionDigestMatches(ring, server, { ...stored, digest: 'ab' }),
      ).toBe(false);
    });
  });
});

describe('the stored digest derivation', () => {
  it('stays fixed for one key and one definition, since bindings persist it', () => {
    const ring = parseCredentialKeys([Buffer.alloc(32, 1).toString('base64')]);

    expect(
      definitionDigest(ring, {
        serverId: 'docs',
        transport: 'http',
        url: 'https://mcp.example/mcp',
        oauth: {},
      }),
    ).toBe('07dc4f9044aa238a3d3d5c3fe0ea98f1eb14133c0bbdd3ffc72bd6b0fefa8787');
  });
});
