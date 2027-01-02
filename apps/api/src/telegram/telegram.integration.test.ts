/**
 * The Telegram channel over HTTP and the real queue: an owner opens a link in
 * Stead, presses Start in a scripted Telegram, and removes the link again.
 */

import { Logger } from '@nestjs/common';
import request from 'supertest';
import { z } from 'zod';

import { registerOwner, startTelegramApp } from '../testing/telegram-app';
import {
  startTelegramBotApi,
  type TelegramBotApi,
} from '../testing/telegram-bot-api';

/** A poll starts within a second of the last one. */
const WAIT = { timeout: 15_000, interval: 100 };
const ROUTE = '/api/v1/me/telegram';

const channelSchema = z.object({
  available: z.boolean(),
  botUsername: z.string().nullable(),
  link: z
    .object({ displayName: z.string(), createdAt: z.iso.datetime() })
    .nullable(),
});

const linkCodeSchema = z.object({ url: z.url(), expiresAt: z.iso.datetime() });

async function register(http: import('http').Server) {
  const { email, cookie } = await registerOwner(http);

  return {
    email,
    read: async () =>
      channelSchema.parse(
        (await request(http).get(ROUTE).set('Cookie', cookie).expect(200)).body,
      ),
    openLink: () =>
      request(http).post(`${ROUTE}/link-codes`).set('Cookie', cookie),
    remove: () =>
      request(http).delete(`${ROUTE}/link`).set('Cookie', cookie).expect(204),
  };
}

describe('the Telegram channel', () => {
  let api: TelegramBotApi;
  let app: Awaited<ReturnType<typeof startTelegramApp>>;
  const account = Date.now();
  const logged = vi.fn();

  beforeAll(async () => {
    for (const level of ['log', 'warn', 'error'] as const)
      vi.spyOn(Logger.prototype, level).mockImplementation(logged);

    api = await startTelegramBotApi();
    app = await startTelegramApp({
      telegram: {
        token: '{env:TEST_TELEGRAM_BOT_TOKEN}',
        apiOrigin: api.origin,
      },
    });
  });

  afterAll(async () => {
    await app?.close();
    api?.close();
    vi.restoreAllMocks();
  });

  it('requires a session on each route', async () => {
    await request(app.http).get(ROUTE).expect(401);
    await request(app.http).post(`${ROUTE}/link-codes`).expect(401);
    await request(app.http).delete(`${ROUTE}/link`).expect(401);
  });

  it('links an account, keeps it from another owner, and removes it', async () => {
    const owner = await register(app.http);
    const other = await register(app.http);
    await vi.waitFor(async () => {
      expect(await owner.read()).toEqual({
        available: true,
        botUsername: 'stead_test_bot',
        link: null,
      });
    }, WAIT);

    const { url } = linkCodeSchema.parse(
      (await owner.openLink().expect(201)).body,
    );

    expect(url).toMatch(/^https:\/\/t\.me\/stead_test_bot\?start=[\w-]{22}$/u);

    api.receive(account, {
      text: `/start ${new URL(url).searchParams.get('start')}`,
    });

    const linked = { link: { displayName: '@ann' } };

    await vi.waitFor(async () => {
      expect(await owner.read()).toMatchObject(linked);
    }, WAIT);
    expect(api.sent.at(-1)?.text).toContain(owner.email);

    // The routes name no account, so another owner reaches only their own.
    expect(await other.read()).toMatchObject({ link: null });
    await other.remove();
    expect(await owner.read()).toMatchObject(linked);

    await owner.remove();
    expect(await owner.read()).toMatchObject({ link: null });
    await owner.remove();
  });

  it('puts the token in no log', async () => {
    api.refuse('getUpdates', { status: 500 });
    await vi.waitFor(() => {
      expect(logged).toHaveBeenCalledWith(
        'Telegram getUpdates failed: refused',
      );
    }, WAIT);

    expect(JSON.stringify(logged.mock.calls)).not.toContain('test-secret');
  });
});

describe('two API processes with one bot', () => {
  it('handle each update one time, and one goes on when the other stops', async () => {
    const api = await startTelegramBotApi();

    const telegram = {
      token: '{env:TEST_TELEGRAM_BOT_TOKEN}',
      apiOrigin: api.origin,
    };

    const first = await startTelegramApp({ telegram });
    const second = await startTelegramApp({ telegram });

    const link = async (
      owner: Awaited<ReturnType<typeof register>>,
      wait = WAIT,
    ) => {
      const { url } = linkCodeSchema.parse((await owner.openLink()).body);
      const code = new URL(url).searchParams.get('start');
      api.receive(Date.now() * 10, { text: `/start ${code}` });
      await vi.waitFor(async () => {
        expect((await owner.read()).link).not.toBeNull();
      }, wait);
    };

    // The bot answers after the commit that the link shows.
    const sent = (count: number) =>
      vi.waitFor(() => {
        expect(api.sent.length).toBeGreaterThanOrEqual(count);
      }, WAIT);

    try {
      const owner = await register(second.http);
      await vi.waitFor(async () => {
        expect((await owner.read()).botUsername).not.toBeNull();
      }, WAIT);
      await link(owner);
      await sent(1);

      await first.close();
      // A poll that stopped with its process waits for the minute of the cron.
      await link(await register(second.http), { ...WAIT, timeout: 130_000 });
      await sent(2);
      expect(api.sent).toHaveLength(2);
    } finally {
      await second.close();
      api.close();
    }
  }, 180_000);
});

describe('an installation without a bot', () => {
  it('reports that the channel is not available', async () => {
    const app = await startTelegramApp({});

    try {
      const owner = await register(app.http);

      expect(await owner.read()).toEqual({
        available: false,
        botUsername: null,
        link: null,
      });
      await owner.openLink().expect(409);
    } finally {
      await app.close();
    }
  });
});
