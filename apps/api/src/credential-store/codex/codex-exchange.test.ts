import { describe, expect, it, vi } from 'vitest';

import { fakeCodexJwt } from '../../testing/codex-test-tokens';
import { DEFAULT_CREDENTIAL_REFRESH_OPTIONS } from '../credential-refresh-options';
import type { CodexLoginSecret } from '../storage/credential-cipher';
import { codexExchange } from './codex-exchange';

const STORED: CodexLoginSecret = {
  accessToken: 'stored-access-token-0000',
  refreshToken: 'stored-refresh-token-000',
  idToken: fakeCodexJwt({
    email: 'old@example.test',
    'https://api.openai.com/auth': { chatgpt_account_id: 'acct-stored' },
  }),
  accountId: 'acct-stored',
};

const ROW = { id: 'row-1' };
const protect = vi.fn<(value: string) => void>();

function exchangeWith(answer: () => Promise<Response>) {
  return codexExchange({
    protect,
    options: { ...DEFAULT_CREDENTIAL_REFRESH_OPTIONS, fetch: vi.fn(answer) },
  });
}

describe('codexExchange', () => {
  it('turns a refresh answer into a replacement with its claims and protects the tokens', async () => {
    const exp = Math.floor(Date.now() / 1000) + 3600;

    const access = fakeCodexJwt({
      exp,
      'https://api.openai.com/auth': { chatgpt_account_id: 'acct-new' },
    });

    const id = fakeCodexJwt({
      email: 'new@example.test',
      'https://api.openai.com/auth': { chatgpt_account_id: 'acct-new' },
    });

    const result = await exchangeWith(() =>
      Promise.resolve(
        Response.json({
          access_token: access,
          refresh_token: 'rotated-refresh-token-0',
          id_token: id,
        }),
      ),
    )(ROW, STORED);

    expect(result).toStrictEqual({
      outcome: 'refreshed',
      secret: {
        accessToken: access,
        refreshToken: 'rotated-refresh-token-0',
        idToken: id,
        accountId: 'acct-new',
      },
      expiresAt: new Date(exp * 1000),
      accountLabel: 'new@example.test',
    });
    expect(protect).toHaveBeenCalledWith(access);
    expect(protect).toHaveBeenCalledWith('rotated-refresh-token-0');
  });

  it('keeps the stored refresh token, id token and account when the answer omits them', async () => {
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const access = fakeCodexJwt({ exp });

    const result = await exchangeWith(() =>
      Promise.resolve(Response.json({ access_token: access })),
    )(ROW, STORED);

    expect(result).toMatchObject({
      outcome: 'refreshed',
      secret: {
        refreshToken: STORED.refreshToken,
        idToken: STORED.idToken,
        accountId: 'acct-stored',
      },
    });
  });

  it('passes a permanent answer on and reports unreadable claims as permanent', async () => {
    await expect(
      exchangeWith(() =>
        Promise.resolve(
          new Response('{"error":"refresh_token_expired"}', { status: 401 }),
        ),
      )(ROW, STORED),
    ).resolves.toStrictEqual({
      outcome: 'permanent',
      reason: 'refresh_token_expired',
    });

    await expect(
      exchangeWith(() =>
        Promise.resolve(Response.json({ access_token: 'not-a-jwt' })),
      )(ROW, STORED),
    ).resolves.toStrictEqual({
      outcome: 'permanent',
      reason: 'invalid_token_claims',
    });
  });

  it('reports a transport failure that left no byte as not sent', async () => {
    const result = await exchangeWith(() =>
      Promise.reject(
        new TypeError('fetch failed', {
          cause: Object.assign(new Error('no route'), { code: 'ENOTFOUND' }),
        }),
      ),
    )(ROW, STORED);

    expect(result).toStrictEqual({ outcome: 'not_sent' });
  });
});
