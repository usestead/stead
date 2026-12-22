import {
  UnprocessableEntityException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { vi } from 'vitest';

import { parseCredentialKeys } from '../credential-store/credential-keys';
import type { ClaimedOwnerLogin } from '../credential-store/mcp-grants';
import { keyedDefinitionDigest } from './oauth/definition-digest';
import { McpOAuthError } from './oauth/oauth-failure';
import type { McpOwnerServerRow } from '../db/schema';
import { declaredServerRow } from '../testing/owner-server-rows';
import { OwnerMcpLoginsController } from './owner-mcp-logins.controller';
import type { OwnerLoginRouteDeps } from './owner-logins/owner-connect';
import type { OwnerConnectOffer } from './owner-logins/owner-login';

const RING = parseCredentialKeys([Buffer.alloc(32, 1).toString('base64')]);

/** A login that passes every check before the callback checks. */
function liveLogin(): ClaimedOwnerLogin {
  return {
    ...expiredLogin(),
    issuerMetadata: {
      issuer: 'https://auth.example',
      authorization_endpoint: 'https://auth.example/authorize',
      token_endpoint: 'https://auth.example/token',
      response_types_supported: ['code'],
    },
    digest: keyedDefinitionDigest(RING, {
      serverId: 'docs',
      transport: 'http',
      url: 'https://mcp.example/mcp',
      oauth: {},
    }),
    target: { machine: 'devl', rootPath: '/srv/work' },
    expiresAt: new Date(10_000),
  };
}

const OFFER: OwnerConnectOffer = {
  authorizationUrl: 'https://auth.example/authorize?state=o.x',
  serverName: 'docs',
  resourceOrigin: 'https://mcp.example',
  issuerHost: 'auth.example',
  scope: { requested: 'read write', added: 'write' },
};

function expiredLogin(): ClaimedOwnerLogin {
  return {
    id: 'login-1',
    serverName: 'docs',
    resource: 'https://mcp.example/mcp',
    issuer: 'https://auth.example',
    issuerMetadata: {},
    client: {
      source: 'document',
      clientId: 'client-1',
      redirectUri: 'https://stead.example/oauth/mcp/callback',
      tokenEndpointAuthMethod: 'none',
    },
    codeVerifier: 'verifier',
    digest: { digest: 'd', keyId: 'k' },
    fence: null,
    expiresAt: new Date(0),
  };
}

function setup(
  options: {
    claimed?: ClaimedOwnerLogin;
    start?: () => Promise<OwnerConnectOffer>;
    declared?: ReadonlyArray<McpOwnerServerRow>;
  } = {},
) {
  const start = vi.fn(options.start ?? (() => Promise.resolve(OFFER)));
  const claim = vi.fn(() => Promise.resolve(options.claimed));

  const deps: OwnerLoginRouteDeps = {
    readEntry: () => Promise.resolve({ url: 'https://mcp.example/mcp' }),
    start,
    bindings: { binding: () => Promise.resolve(undefined) },
    declarations: { list: () => Promise.resolve(options.declared ?? []) },
    chatRoot: () => Promise.resolve('machine://devl/srv/work'),
    login: {
      registry: {
        resolveClient: () => Promise.reject(new Error('unused')),
        rejectExchange: () => Promise.resolve('invalid_client'),
      },
      logins: {
        challengeScope: () => Promise.resolve(undefined),
        start: () => Promise.resolve(),
        claim,
        discard: () => Promise.resolve(),
        finish: () => Promise.resolve('login_gone'),
      },
      registrations: { find: () => Promise.resolve(undefined) },
      clients: [],
      ring: RING,
      fetchFor: () => ({
        resource: () => Promise.reject(new Error('no network')),
        authorization: () => Promise.reject(new Error('no network')),
        dispose: () => undefined,
      }),
      readEntry: () => Promise.resolve({ url: 'https://mcp.example/mcp' }),
      readDeclared: () => Promise.resolve(undefined),
      discardTokens: () => undefined,
      protect: () => undefined,
      now: () => 1000,
    },
  };

  return { controller: new OwnerMcpLoginsController(deps), start, claim };
}

async function rejectionOf(run: Promise<unknown>): Promise<Error> {
  try {
    await run;
  } catch (error) {
    if (error instanceof Error) return error;
  }

  throw new Error('the request succeeded');
}

describe('OwnerMcpLoginsController', () => {
  it('returns the Connect offer as an allowlisted response', async () => {
    const test = setup({
      start: () => Promise.resolve(Object.assign({ extra: 'not sent' }, OFFER)),
    });

    await expect(
      test.controller.connect('owner-a', {
        chatId: 'chat-1',
        server: 'docs',
      }),
    ).resolves.toStrictEqual({
      warning: null,
      authorizationUrl: OFFER.authorizationUrl,
      serverName: 'docs',
      resourceOrigin: 'https://mcp.example',
      issuerHost: 'auth.example',
      scope: { requested: 'read write', added: 'write' },
    });
    expect(test.start).toHaveBeenCalledWith(
      expect.objectContaining({ ownerUserId: 'owner-a', chatId: 'chat-1' }),
    );
  });

  it('answers 404 for a binding the caller does not hold', async () => {
    const test = setup();

    await expect(
      rejectionOf(test.controller.connectBinding('owner-a', 'binding-1')),
    ).resolves.toBeInstanceOf(NotFoundException);
  });

  it('starts a login for an `oauth` declaration, and answers 404 for any other id', async () => {
    const test = setup({ declared: [declaredServerRow()] });

    await expect(
      test.controller.connectDeclaration('owner-a', 'server-1'),
    ).resolves.toMatchObject({ authorizationUrl: OFFER.authorizationUrl });
    await expect(
      rejectionOf(test.controller.connectDeclaration('owner-a', 'server-2')),
    ).resolves.toBeInstanceOf(NotFoundException);
  });

  it('answers a failed Connect from a declaration with its closed reason', async () => {
    const test = setup({
      declared: [declaredServerRow()],
      start: () => Promise.reject(new McpOAuthError('no_client')),
    });

    const error = await rejectionOf(
      test.controller.connectDeclaration('owner-a', 'server-1'),
    );

    expect(
      error instanceof UnprocessableEntityException
        ? error.getResponse()
        : undefined,
    ).toStrictEqual({ reason: 'no_client' });
  });

  it('answers a failed Connect with its closed reason only', async () => {
    const test = setup({
      start: () => Promise.reject(new McpOAuthError('issuer_unverifiable')),
    });

    const error = await rejectionOf(
      test.controller.connect('owner-a', { chatId: 'chat-1', server: 'docs' }),
    );

    expect(error).toBeInstanceOf(UnprocessableEntityException);
    expect(
      error instanceof UnprocessableEntityException
        ? error.getResponse()
        : undefined,
    ).toStrictEqual({ reason: 'issuer_unverifiable' });
  });

  it('passes an unexpected failure through', async () => {
    const test = setup({ start: () => Promise.reject(new Error('database')) });

    await expect(
      test.controller.connect('owner-a', { chatId: 'chat-1', server: 'docs' }),
    ).rejects.toThrow('database');
  });

  it('answers 404 when no login of the caller matches the state', async () => {
    const test = setup();

    const error = await rejectionOf(
      test.controller.complete('owner-b', {
        code: 'code-1',
        state: 'o.state',
        iss: 'https://auth.example',
      }),
    );

    expect(error).toBeInstanceOf(NotFoundException);
    expect(
      error instanceof NotFoundException ? error.getResponse() : undefined,
    ).toStrictEqual({ reason: 'login_not_found' });
    expect(test.claim).toHaveBeenCalledWith('owner-b', 'o.state');
  });

  it('answers 422 with the reason of a failed completion, and logs only that reason', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockReturnValue(undefined);
    const test = setup({ claimed: expiredLogin() });

    const error = await rejectionOf(
      test.controller.complete('owner-a', { code: 'code-1', state: 'o.state' }),
    );

    expect(error).toBeInstanceOf(UnprocessableEntityException);
    expect(
      error instanceof UnprocessableEntityException
        ? error.getResponse()
        : undefined,
    ).toStrictEqual({ reason: 'login_expired' });
    expect(warn.mock.calls).toStrictEqual([
      ['An owner MCP login failed: login_expired.'],
    ]);
    warn.mockRestore();
  });

  it.each([
    [
      'passes the issuer segment of the path',
      { segment: 'A'.repeat(43) },
      'issuer_mismatch',
    ],
    [
      'passes the iss of the callback',
      { iss: 'https://other.example' },
      'issuer_mismatch',
    ],
    ['sends the code when neither is wrong', {}, 'invalid_client'],
  ])('%s to the completion', async (_name, extra, reason) => {
    const test = setup({ claimed: liveLogin() });

    const error = await rejectionOf(
      test.controller.complete('owner-a', {
        code: 'code-1',
        state: 'o.state',
        ...extra,
      }),
    );

    expect(
      error instanceof UnprocessableEntityException
        ? error.getResponse()
        : undefined,
    ).toStrictEqual({ reason });
  });
});
