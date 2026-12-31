/** The API with a Telegram channel, for the integration tests of the channel. */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';

import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';

import { AppModule } from '../app.module';
import { configureApp } from '../app.setup';
import type { RawChannelsConfig } from '../instance-config/stead-config';
import { ModelsService } from '../models/models.service';
import { CanonicalSearchCoverageService } from '../search/canonical-search-activation.service';
import { cookieOf, expectRegisteredUserId, FakeModelsService } from './support';
import { TELEGRAM_TOKEN } from './telegram-bot-api';
import { TEST_PASSWORD } from './test-password';

/** Starts the API with one configuration, and restores the last one on close. */
export async function startTelegramApp(channels: RawChannelsConfig) {
  const directory = mkdtempSync(path.join(tmpdir(), 'telegram-config-'));
  const file = path.join(directory, 'stead.config.json');

  writeFileSync(
    file,
    JSON.stringify({
      channels,
      tools: { permissions: { read: { allow: true } } },
    }),
  );
  vi.stubEnv('STEAD_CONFIG_PATH', file);
  vi.stubEnv('TEST_TELEGRAM_BOT_TOKEN', TELEGRAM_TOKEN);
  const models = new FakeModelsService();
  models.defaultSelector = models.client.model;

  const testing = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(CanonicalSearchCoverageService)
    .useValue({ assertReady: () => Promise.resolve() })
    .overrideProvider(ModelsService)
    .useValue(models)
    .compile();

  const app: INestApplication<Server> = testing.createNestApplication();

  configureApp(app);
  await app.listen(0);

  return {
    app,
    http: app.getHttpServer(),
    models,
    close: async () => {
      await app.close();

      vi.unstubAllEnvs();
      rmSync(directory, { recursive: true, force: true });
    },
  };
}

export type TelegramApp = Awaited<ReturnType<typeof startTelegramApp>>;

/** A new owner with a session. */
export async function registerOwner(http: Server) {
  const email = `telegram-${crypto.randomUUID()}@test.com`;

  const response = await request(http)
    .post('/auth/v1/register')
    .send({ email, password: TEST_PASSWORD, name: 'Owner' });

  const body: unknown = response.body;
  expectRegisteredUserId(body);

  return { id: body.user.id, email, cookie: cookieOf(response) };
}
