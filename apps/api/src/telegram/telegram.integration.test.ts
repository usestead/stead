/**
 * The Telegram channel over HTTP and the real queue: an owner opens a link in
 * Stead, presses Start in a scripted Telegram, and removes the link again.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { Logger, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { z } from 'zod';

import { AppModule } from '../app.module';
import { configureApp } from '../app.setup';
import type { RawChannelsConfig } from '../instance-config/stead-config';
import { CanonicalSearchCoverageService } from '../search/canonical-search-activation.service';
import { cookieOf } from '../testing/support';
import {
  startTelegramBotApi,
  TELEGRAM_TOKEN,
  type TelegramBotApi,
} from '../testing/telegram-bot-api';
import { TEST_PASSWORD } from '../testing/test-password';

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

/** Starts the API with one configuration, and restores the last one on close. */
async function startApp(channels: RawChannelsConfig) {
  const directory = mkdtempSync(path.join(tmpdir(), 'telegram-config-'));
  const file = path.join(directory, 'stead.config.json');

  writeFileSync(
    file,
    JSON.stringify({
      channels,
      tools: { permissions: { read: { allow: true } } },
    }),
  );
  const previous = process.env.STEAD_CONFIG_PATH;
  process.env.STEAD_CONFIG_PATH = file;

  const testing = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(CanonicalSearchCoverageService)
    .useValue({ assertReady: () => Promise.resolve() })
    .compile();

  const app: INestApplication<import('http').Server> =
    testing.createNestApplication();

  configureApp(app);
  await app.listen(0);

  return {
    http: app.getHttpServer(),
    close: async () => {
      await app.close();
      process.env.STEAD_CONFIG_PATH = previous;
      rmSync(directory, { recursive: true, force: true });
    },
  };
}

async function register(http: import('http').Server) {
  const email = `telegram-${crypto.randomUUID()}@test.com`;

  const cookie = cookieOf(
    await request(http)
      .post('/auth/v1/register')
      .send({ email, password: TEST_PASSWORD, name: 'Owner' }),
  );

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
  let app: Awaited<ReturnType<typeof startApp>>;
  const account = Date.now();
  const logged = vi.fn();

  beforeAll(async () => {
    process.env.TEST_TELEGRAM_BOT_TOKEN = TELEGRAM_TOKEN;

    for (const level of ['log', 'warn', 'error'] as const)
      vi.spyOn(Logger.prototype, level).mockImplementation(logged);

    api = await startTelegramBotApi();
    app = await startApp({
      telegram: {
        token: '{env:TEST_TELEGRAM_BOT_TOKEN}',
        apiOrigin: api.origin,
      },
    });
  });

  afterAll(async () => {
    await app?.close();
    api?.close();
    delete process.env.TEST_TELEGRAM_BOT_TOKEN;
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

describe('an installation without a bot', () => {
  it('reports that the channel is not available', async () => {
    const app = await startApp({});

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
