import {
  CredentialDecryptError,
  PAYLOAD_FORMAT,
  openCodexLogin,
  openMcpClient,
  openMcpGrant,
  openMcpHeader,
  openLoginVerifier,
  openStaticKey,
  sealLoginVerifier,
  sealPayload,
} from './credential-cipher';
import { parseCredentialKeys } from '../credential-keys';
import type { PayloadBinding } from './credential-cipher';

const materialA = Buffer.alloc(32, 1);
const materialB = Buffer.alloc(32, 2);
const ringA = parseCredentialKeys([materialA.toString('base64')]);

const binding: PayloadBinding = {
  id: 'row-a',
  ownerUserId: null,
  name: 'alpha',
  service: 'static',
  kind: 'api_key',
};

const plaintext = { key: 'secret-value' };

function expectDecryptError(
  action: () => void,
  reason: CredentialDecryptError['reason'],
): void {
  let caught: unknown;

  try {
    action();
  } catch (error) {
    caught = error;
  }

  expect(caught).toBeInstanceOf(CredentialDecryptError);
  expect(caught).toMatchObject({ reason });
}

describe('credential payload cipher', () => {
  it('round trips a payload', () => {
    const sealed = sealPayload(ringA, binding, plaintext);

    expect(openStaticKey(ringA, binding, sealed)).toEqual(plaintext);
    expect(sealed.keyId).toBe(ringA.primary?.id);
    expect(sealed.payloadFormat).toBe(PAYLOAD_FORMAT);
  });

  it('uses a fresh nonce for two seals of the same plaintext', () => {
    const first = sealPayload(ringA, binding, plaintext);
    const second = sealPayload(ringA, binding, plaintext);

    expect(first.payload.subarray(0, 12)).not.toEqual(
      second.payload.subarray(0, 12),
    );
    expect(first.payload).not.toEqual(second.payload);
  });

  it('A copied ciphertext does not decrypt', () => {
    const sealed = sealPayload(ringA, binding, plaintext);
    const copiedBinding = { ...binding, id: 'row-b', ownerUserId: 'owner-b' };
    let caught: unknown;

    try {
      openStaticKey(ringA, copiedBinding, sealed);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(CredentialDecryptError);
    expect(caught).toMatchObject({ reason: 'authentication_failed' });
    expect(caught).toBeInstanceOf(Error);

    if (caught instanceof Error) {
      expect(caught.message).not.toContain(plaintext.key);
    }
  });

  it('A swap of two names does not decrypt', () => {
    const sealed = sealPayload(ringA, binding, plaintext);

    expectDecryptError(
      () => openStaticKey(ringA, { ...binding, name: 'beta' }, sealed),
      'authentication_failed',
    );
  });

  it('A changed ciphertext does not decrypt', () => {
    const sealed = sealPayload(ringA, binding, plaintext);
    const ciphertextChanged = Buffer.from(sealed.payload);
    ciphertextChanged[12] = (ciphertextChanged[12] ?? 0) ^ 1;
    const tagChanged = Buffer.from(sealed.payload);
    tagChanged[tagChanged.length - 1] = (tagChanged.at(-1) ?? 0) ^ 1;

    expectDecryptError(
      () =>
        openStaticKey(ringA, binding, {
          ...sealed,
          payload: ciphertextChanged,
        }),
      'authentication_failed',
    );
    expectDecryptError(
      () => openStaticKey(ringA, binding, { ...sealed, payload: tagChanged }),
      'authentication_failed',
    );
  });

  it('rejects an unknown key id', () => {
    const sealed = sealPayload(ringA, binding, plaintext);

    expectDecryptError(
      () => openStaticKey(ringA, binding, { ...sealed, keyId: 'unknown' }),
      'unknown_key_id',
    );
  });

  it('opens a payload sealed by the second key in a ring', () => {
    const ringB = parseCredentialKeys([materialB.toString('base64')]);

    const twoKeyRing = parseCredentialKeys([
      materialB.toString('base64'),
      materialA.toString('base64'),
    ]);

    const sealed = sealPayload(ringA, binding, plaintext);

    expect(openStaticKey(twoKeyRing, binding, sealed)).toEqual(plaintext);
    expect(twoKeyRing.primary?.id).toBe(ringB.primary?.id);
  });

  it('a new write uses the first key', () => {
    const ring = parseCredentialKeys([
      materialB.toString('base64'),
      materialA.toString('base64'),
    ]);

    const sealed = sealPayload(ring, binding, plaintext);

    expect(sealed.keyId).toBe(ring.primary?.id);
  });

  it('rejects a static key opened as a Codex login', () => {
    const sealed = sealPayload(ringA, binding, plaintext);

    expectDecryptError(
      () => openCodexLogin(ringA, binding, sealed),
      'unsupported_format',
    );
  });

  it('rejects unsupported payload formats', () => {
    const sealed = sealPayload(ringA, binding, plaintext);

    expectDecryptError(
      () =>
        openStaticKey(ringA, binding, {
          ...sealed,
          payloadFormat: PAYLOAD_FORMAT + 1,
        }),
      'unsupported_format',
    );
  });
  it('binds nullable owner and name as empty strings in authenticated data', () => {
    const sealed = sealPayload(ringA, binding, plaintext);
    expect(
      openStaticKey(ringA, { ...binding, ownerUserId: '' }, sealed),
    ).toEqual(plaintext);

    const ownerBound = { ...binding, ownerUserId: 'owner-a', name: null };
    const ownerSealed = sealPayload(ringA, ownerBound, plaintext);
    expect(
      openStaticKey(ringA, { ...ownerBound, name: '' }, ownerSealed),
    ).toEqual(plaintext);
  });

  it('round trips complete Codex login values', () => {
    const oauthBinding: PayloadBinding = {
      ...binding,
      service: 'openai-codex',
      kind: 'oauth',
    };

    const secret = {
      accessToken: 'access-token',
      refreshToken: 'refresh-token',
      idToken: 'identity-token',
      accountId: 'account-id',
    };

    const sealed = sealPayload(ringA, oauthBinding, secret);

    expect(openCodexLogin(ringA, oauthBinding, sealed)).toEqual(secret);
  });
  it('reports the decryption error name and exact message', () => {
    const sealed = sealPayload(ringA, binding, plaintext);
    let caught: unknown;

    try {
      openStaticKey(ringA, binding, { ...sealed, keyId: 'missing' });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(CredentialDecryptError);
    expect(caught).toMatchObject({
      name: 'CredentialDecryptError',
      message: 'credential payload could not be decrypted (unknown_key_id)',
    });
  });

  it('rejects empty secrets for every credential field', () => {
    const oauthBinding: PayloadBinding = {
      ...binding,
      service: 'openai-codex',
      kind: 'oauth',
    };

    for (const field of [
      'accessToken',
      'refreshToken',
      'idToken',
      'accountId',
    ] as const) {
      const sealed = sealPayload(ringA, oauthBinding, {
        accessToken: 'a',
        refreshToken: 'r',
        idToken: 'i',
        accountId: 'c',
        [field]: '',
      });

      expectDecryptError(
        () => openCodexLogin(ringA, oauthBinding, sealed),
        'authentication_failed',
      );
    }

    const emptyKey = sealPayload(ringA, binding, { key: '' });
    expectDecryptError(
      () => openStaticKey(ringA, binding, emptyKey),
      'authentication_failed',
    );
  });

  it('rejects truncated payloads and empty key rings with stable errors', () => {
    const sealed = sealPayload(ringA, binding, plaintext);
    expectDecryptError(
      () =>
        openStaticKey(ringA, binding, { ...sealed, payload: Buffer.alloc(0) }),
      'authentication_failed',
    );

    let caught: unknown;

    try {
      sealPayload(parseCredentialKeys([]), binding, plaintext);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(Error);
    expect(caught).toMatchObject({
      name: 'Error',
      message: 'no credential encryption key is configured',
    });
  });
});

describe('MCP payload binding', () => {
  const grantBinding: PayloadBinding = {
    id: 'row-g',
    ownerUserId: null,
    name: null,
    service: 'mcp',
    kind: 'oauth',
    resource: 'https://a.example/mcp',
    issuer: 'https://i.example',
  };

  const grant = {
    accessToken: 'access',
    refreshToken: 'refresh',
    tokenType: 'Bearer',
    scope: 'read',
    resource: 'https://a.example/mcp/',
    issuer: 'https://i.example',
    tokenEndpoint: 'https://i.example/token',
    clientId: 'client-1',
    tokenEndpointAuthMethod: 'none',
  } as const;

  it('The payload records the client', () => {
    const sealed = sealPayload(ringA, grantBinding, grant);
    const opened = openMcpGrant(ringA, grantBinding, sealed);

    expect(opened).toStrictEqual(grant);
    expect(opened.clientId).toBe('client-1');
    expect(opened.tokenEndpoint).toBe('https://i.example/token');
    expect(opened.tokenEndpointAuthMethod).toBe('none');
  });

  it.each([
    ['resource', { resource: 'https://a.example/other' }],
    ['issuer', { issuer: 'https://j.example' }],
  ])('A grant moved to another %s does not decrypt', (_name, moved) => {
    const sealed = sealPayload(ringA, grantBinding, grant);

    expectDecryptError(
      () => openMcpGrant(ringA, { ...grantBinding, ...moved }, sealed),
      'authentication_failed',
    );
  });

  describe('header values', () => {
    const headerBinding: PayloadBinding = {
      id: 'row-h',
      ownerUserId: 'owner-a',
      name: null,
      service: 'mcp',
      kind: 'header',
      resource: 'https://a.example',
      issuer: null,
    };

    const secret = { name: 'X-Api-Key', value: 'v-1' };

    it('opens the header name and value of its row', () => {
      const sealed = sealPayload(ringA, headerBinding, secret);

      expect(openMcpHeader(ringA, headerBinding, sealed)).toStrictEqual(secret);
    });

    it.each([
      ['origin', { resource: 'https://b.example' }],
      ['owner', { ownerUserId: 'owner-b' }],
      ['kind', { kind: 'oauth' as const }],
    ])(
      'A header value moved to another %s does not decrypt',
      (_name, moved) => {
        const sealed = sealPayload(ringA, headerBinding, secret);

        expectDecryptError(
          () => openMcpHeader(ringA, { ...headerBinding, ...moved }, sealed),
          _name === 'kind' ? 'unsupported_format' : 'authentication_failed',
        );
      },
    );
  });

  it('binds the resource and the issuer in order for MCP rows only', () => {
    const swapped = {
      ...grantBinding,
      resource: grantBinding.issuer,
      issuer: grantBinding.resource,
    };

    const sealed = sealPayload(ringA, grantBinding, grant);

    expectDecryptError(
      () => openMcpGrant(ringA, swapped, sealed),
      'authentication_failed',
    );

    // A static row ignores the two fields, so its bytes cannot depend on them.
    const withFields = { ...binding, resource: 'x', issuer: 'y' };
    const staticSealed = sealPayload(ringA, binding, plaintext);

    expect(openStaticKey(ringA, withFields, staticSealed)).toEqual(plaintext);
  });

  it('opens a client registration and refuses it as a grant', () => {
    const clientBinding: PayloadBinding = {
      ...grantBinding,
      id: 'row-c',
      kind: 'oauth_client',
      resource: null,
    };

    const client = {
      clientId: 'c',
      clientSecret: 's',
      redirectUri: 'https://stead.example/oauth/mcp/callback',
      tokenEndpointAuthMethod: 'client_secret_post',
    } as const;

    const sealed = sealPayload(ringA, clientBinding, client);

    expect(openMcpClient(ringA, clientBinding, sealed)).toStrictEqual(client);
    expectDecryptError(
      () => openMcpGrant(ringA, clientBinding, sealed),
      'unsupported_format',
    );
  });

  it('binds a missing resource or issuer as an empty one, and an empty one as no row', () => {
    const client = {
      clientId: 'c',
      redirectUri: 'https://stead.example/oauth/mcp/callback',
      tokenEndpointAuthMethod: 'none',
    } as const;

    const omitted: PayloadBinding = {
      id: 'row-c',
      ownerUserId: null,
      name: null,
      service: 'mcp',
      kind: 'oauth_client',
    };

    const sealed = sealPayload(ringA, omitted, client);

    for (const spelling of [
      { resource: null, issuer: null },
      { resource: '', issuer: '' },
    ]) {
      expect(openMcpClient(ringA, { ...omitted, ...spelling }, sealed)).toEqual(
        client,
      );
    }

    expectDecryptError(
      () =>
        openMcpClient(
          ringA,
          { ...omitted, issuer: 'https://i.example' },
          sealed,
        ),
      'authentication_failed',
    );
    expectDecryptError(
      () =>
        openMcpClient(
          ringA,
          { ...omitted, resource: 'https://a.example/mcp' },
          sealed,
        ),
      'authentication_failed',
    );
  });

  it('keeps a client secret of any length and refuses an empty one', () => {
    const clientBinding: PayloadBinding = {
      ...grantBinding,
      id: 'row-c',
      kind: 'oauth_client',
      resource: null,
    };

    const client = {
      clientId: 'client-with-a-long-id',
      redirectUri: 'https://stead.example/oauth/mcp/callback',
      tokenEndpointAuthMethod: 'client_secret_post',
    } as const;

    const long = { ...client, clientSecret: 'a-long-client-secret' };

    expect(
      openMcpClient(
        ringA,
        clientBinding,
        sealPayload(ringA, clientBinding, long),
      ),
    ).toStrictEqual(long);

    expectDecryptError(
      () =>
        openMcpClient(
          ringA,
          clientBinding,
          sealPayload(ringA, clientBinding, { ...client, clientSecret: '' }),
        ),
      'authentication_failed',
    );
  });

  it('refuses an MCP grant opened as a Codex login', () => {
    const sealed = sealPayload(ringA, grantBinding, grant);

    expectDecryptError(
      () => openCodexLogin(ringA, grantBinding, sealed),
      'unsupported_format',
    );
  });

  it('An existing Codex row still decrypts', () => {
    // Sealed by the code before MCP rows existed (fixed key 0x01 x 32).
    const sealed = {
      keyId: '72cd6e8422c407fb',
      payloadFormat: 1,
      payload: Buffer.from(
        'b4cGnFHTfPWpyaV4WDg5Wkenaz0wPZp8vGvMKbHz1JL5mmMHdrKoE1Tw5O3bii8oCFbRr+vd5bAi7IS20Pj+LjPqmkL8UpRagc7WZTWssD/8sAFT4CkpCLfaoRk1sUZjvkjf0lsF',
        'base64',
      ),
    };

    const codexBinding: PayloadBinding = {
      id: '00000000-0000-4000-8000-000000000001',
      ownerUserId: null,
      name: 'codex',
      service: 'openai-codex',
      kind: 'oauth',
    };

    expect(openCodexLogin(ringA, codexBinding, sealed)).toStrictEqual({
      accessToken: 'at',
      refreshToken: 'rt',
      idToken: 'it',
      accountId: 'acct',
    });
  });
});

describe('owner login verifier', () => {
  const login = { loginId: 'login-a', ownerUserId: 'owner-a' };

  it('round trips the verifier of one login', () => {
    const sealed = sealLoginVerifier(ringA, login, 'verifier-1');

    expect(sealed.payload.toString('utf8')).not.toContain('verifier-1');
    expect(openLoginVerifier(ringA, login, sealed)).toBe('verifier-1');
  });

  it.each([
    ['another login', { ...login, loginId: 'login-b' }],
    ['another owner', { ...login, ownerUserId: 'owner-b' }],
  ])('does not decrypt for %s', (_name, moved) => {
    const sealed = sealLoginVerifier(ringA, login, 'verifier-1');

    expectDecryptError(
      () => openLoginVerifier(ringA, moved, sealed),
      'authentication_failed',
    );
  });

  it('does not decrypt as a grant payload', () => {
    const sealed = sealLoginVerifier(ringA, login, 'verifier-1');

    expectDecryptError(
      () =>
        openMcpGrant(
          ringA,
          {
            id: login.loginId,
            ownerUserId: login.ownerUserId,
            name: null,
            service: 'mcp',
            kind: 'oauth',
          },
          sealed,
        ),
      'authentication_failed',
    );
  });
});
