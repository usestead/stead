import type { Server } from 'node:http';

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { z } from 'zod';

import { AppModule } from '../app.module';
import { configureApp } from '../app.setup';
import { ChatsRepository } from '../chats/chats-repository';
import { chatLinks } from '../db/schema';
import { TenantDbService } from '../db/tenant-db.service';
import { parsePullRequestLink } from '../github/pull-request-link';
import { InstanceConfigService } from '../instance-config/instance-config.service';
import { ModelsService } from '../models/models.service';
import { CanonicalSearchCoverageService } from '../search/canonical-search-activation.service';
import {
  FakeModelsService,
  cookieOf,
  expectRegisteredUserId,
} from '../testing/support';
import { TEST_PASSWORD } from '../testing/test-password';
import { ChatLinkStore } from './chat-link-store';

if (process.env['TEST_DATABASE_URL'] === undefined)
  throw new Error('Run this suite with pnpm --filter api test:integration.');

vi.setConfig({ testTimeout: 60_000 });

const idOf = (response: { body: unknown }) =>
  z.object({ id: z.string() }).parse(response.body).id;

const itemsOf = (response: { body: unknown }) =>
  z.object({ items: z.array(z.unknown()) }).parse(response.body).items;

const pr = (n: number, owner = 'usestead') =>
  `https://github.com/${owner}/stead/pull/${String(n)}`;

describe('/chats/:chatId/links', () => {
  let app: INestApplication<Server>;
  let http: Server;
  let tenantDb: TenantDbService;

  beforeAll(async () => {
    // No GitHub token: every link lists without status and nothing is sent.
    const instanceConfig = new InstanceConfigService();
    instanceConfig.config.github = {};

    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CanonicalSearchCoverageService)
      .useValue({ assertReady: () => Promise.resolve() })
      .overrideProvider(ModelsService)
      .useValue(new FakeModelsService())
      .overrideProvider(InstanceConfigService)
      .useValue(instanceConfig)
      .compile();

    app = mod.createNestApplication();
    configureApp(app);
    await app.listen(0);
    http = app.getHttpServer();
    tenantDb = app.get(TenantDbService);
  });

  afterAll(async () => {
    await app?.close();
  });

  async function owner() {
    const registered = await request(http)
      .post('/auth/v1/register')
      .send({
        email: `chat-links-${crypto.randomUUID()}@example.com`,
        password: TEST_PASSWORD,
        name: 'Owner',
      });

    const body: unknown = registered.body;
    expectRegisteredUserId(body);

    const ownerUserId = body.user.id;
    const cookie = cookieOf(registered);

    const chat = () =>
      tenantDb.runAs(ownerUserId, (tx) =>
        new ChatsRepository(tx).create({ ownerUserId, title: 'links' }),
      );

    return {
      ownerUserId,
      chat,
      list: (chatId: string) =>
        request(http)
          .get(`/api/v1/chats/${chatId}/links`)
          .set('Cookie', cookie),
      add: (chatId: string, url: string) =>
        request(http)
          .post(`/api/v1/chats/${chatId}/links`)
          .set('Cookie', cookie)
          .send({ url }),
      remove: (chatId: string, linkId: string) =>
        request(http)
          .delete(`/api/v1/chats/${chatId}/links/${linkId}`)
          .set('Cookie', cookie),
    };
  }

  it('reports each add result and lists the links in creation order', async () => {
    const a = await owner();
    const { id: chatId } = await a.chat();

    const created = await a.add(chatId, `${pr(7, 'Usestead')}#issuecomment-1`);

    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      url: pr(7, 'Usestead'),
      number: 7,
      origin: 'owner',
      status: null,
    });

    const again = await a.add(chatId, pr(7));

    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({
      id: idOf(created),
      url: pr(7, 'Usestead'),
    });

    // A later link whose URL sorts first, so URL order would differ.
    expect((await a.add(chatId, pr(3, 'Acme'))).status).toBe(201);

    const invalid = await a.add(
      chatId,
      'https://github.com/usestead/stead/issues/7',
    );

    expect(invalid.status).toBe(400);
    expect(invalid.body).toMatchObject({ code: 'invalid_path' });

    const listed = await a.list(chatId);

    expect(listed.status).toBe(200);
    expect(listed.body).toMatchObject({
      items: [
        { url: pr(7, 'Usestead'), number: 7, status: null },
        { url: pr(3, 'Acme'), number: 3, status: null },
      ],
    });
  });

  it('refuses the 51st link with limit and still admits a repeat', async () => {
    const a = await owner();
    const { id: chatId } = await a.chat();

    await tenantDb.runAs(a.ownerUserId, (tx) =>
      tx.insert(chatLinks).values(
        Array.from({ length: 50 }, (_, index) => ({
          chatId,
          ownerUserId: a.ownerUserId,
          url: pr(index + 1),
          linkKey: pr(index + 1),
          origin: 'owner' as const,
        })),
      ),
    );

    const over = await a.add(chatId, pr(51));

    expect(over.status).toBe(409);
    expect(over.body).toMatchObject({ code: 'limit' });
    expect((await a.add(chatId, pr(1))).status).toBe(200);
  });

  it('refuses an add and a remove on an archived Chat', async () => {
    const a = await owner();
    const { id: chatId } = await a.chat();
    const linked = await a.add(chatId, pr(7));

    await tenantDb.runAs(a.ownerUserId, (tx) =>
      new ChatsRepository(tx).update(chatId, a.ownerUserId, { archived: true }),
    );

    const added = await a.add(chatId, pr(8));

    expect(added.status).toBe(409);
    expect(added.body).toMatchObject({ code: 'archived' });

    const removed = await a.remove(chatId, idOf(linked));

    expect(removed.status).toBe(409);
    expect(removed.body).toMatchObject({ code: 'archived' });
    expect(itemsOf(await a.list(chatId))).toHaveLength(1);
  });

  it('removes a link that the assistant made', async () => {
    const a = await owner();
    const { id: chatId } = await a.chat();
    const target = parsePullRequestLink(pr(7));

    if (target === undefined) throw new Error('unparsed');

    const result = await tenantDb.runAs(a.ownerUserId, (tx) =>
      new ChatLinkStore(tx).add(
        { chatId, ownerUserId: a.ownerUserId },
        target,
        {
          origin: 'tool',
          runId: crypto.randomUUID(),
        },
      ),
    );

    if (!('link' in result)) throw new Error('link failed');

    expect(itemsOf(await a.list(chatId))).toMatchObject([{ origin: 'tool' }]);
    expect((await a.remove(chatId, result.link.id)).status).toBe(204);
    expect(itemsOf(await a.list(chatId))).toEqual([]);
    expect((await a.remove(chatId, result.link.id)).status).toBe(404);
  });

  it('answers 404 for a link of another Chat of the owner', async () => {
    const a = await owner();
    const chatA = await a.chat();
    const chatB = await a.chat();
    const linked = await a.add(chatB.id, pr(7));

    expect((await a.remove(chatA.id, idOf(linked))).status).toBe(404);
    expect(itemsOf(await a.list(chatB.id))).toHaveLength(1);
  });

  it('answers another owner as for a Chat that does not exist', async () => {
    const a = await owner();
    const b = await owner();
    const { id: chatId } = await a.chat();
    const linked = await a.add(chatId, pr(7));

    expect((await b.list(chatId)).status).toBe(404);
    expect((await b.add(chatId, pr(8))).status).toBe(404);
    expect((await b.remove(chatId, idOf(linked))).status).toBe(404);
    expect((await b.list(crypto.randomUUID())).status).toBe(404);
    expect(itemsOf(await a.list(chatId))).toMatchObject([{ url: pr(7) }]);
  });
});
