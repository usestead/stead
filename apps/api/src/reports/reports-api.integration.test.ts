import type { Server } from 'node:http';

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { v7 as uuidv7 } from 'uuid';
import { z } from 'zod';

import { AppModule } from '../app.module';
import { configureApp } from '../app.setup';
import { ChatsRepository, MessagesRepository } from '../chats/chats-repository';
import { reports, runs, type ReportType } from '../db/schema';
import { TenantDbService } from '../db/tenant-db.service';
import { InstanceConfigService } from '../instance-config/instance-config.service';
import { ModelsService } from '../models/models.service';
import { RunsRepository } from '../runs/runs-repository';
import { CanonicalSearchCoverageService } from '../search/canonical-search-activation.service';
import {
  FakeModelsService,
  cookieOf,
  expectRegisteredUserId,
} from '../testing/support';
import { TEST_PASSWORD } from '../testing/test-password';

if (process.env['TEST_DATABASE_URL'] === undefined)
  throw new Error('Run this suite with pnpm --filter api test:integration.');

vi.setConfig({ testTimeout: 60_000 });

const pageOf = (response: { body: unknown }) =>
  z
    .object({
      items: z.array(
        z.object({ id: z.string(), createdAt: z.unknown() }).loose(),
      ),
      nextCursor: z.string().nullable(),
      counts: z.array(z.object({ type: z.string(), count: z.number() })),
    })
    .parse(response.body);

const idsOf = (response: { body: unknown }) =>
  pageOf(response).items.map(({ id }) => id);

describe('/reports', () => {
  let app: INestApplication<Server>;
  let http: Server;
  let tenantDb: TenantDbService;

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CanonicalSearchCoverageService)
      .useValue({ assertReady: () => Promise.resolve() })
      .overrideProvider(ModelsService)
      .useValue(new FakeModelsService())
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
    const email = `reports-${crypto.randomUUID()}@example.com`;

    const registered = await request(http).post('/auth/v1/register').send({
      email,
      password: TEST_PASSWORD,
      name: 'Owner',
    });

    const body: unknown = registered.body;
    expectRegisteredUserId(body);

    const ownerUserId = body.user.id;
    const cookie = cookieOf(registered);

    /** A Chat with one Run and one report per type, in order. */
    const seed = (types: Array<ReportType>) =>
      tenantDb.runAs(ownerUserId, async (tx) => {
        const chat = await new ChatsRepository(tx).create({
          ownerUserId,
          title: 'Reported Chat',
        });

        const message = await new MessagesRepository(tx).create({
          chatId: chat.id,
          role: 'user',
          senderUserId: ownerUserId,
          parts: [{ type: 'text', text: 'q' }],
        });

        const run = await new RunsRepository(tx).create({
          chatId: chat.id,
          messageId: message.id,
          userId: ownerUserId,
          modelId: 'system:test:model',
        });

        const ids: Array<string> = [];

        for (const [index, type] of types.entries()) {
          const id = uuidv7();

          await tx.insert(reports).values({
            id,
            ownerUserId,
            chatId: chat.id,
            runId: run.id,
            messageId: message.id,
            toolCallId: `call-${String(index)}`,
            type,
            description: `observation ${String(index)}`,
            modelId: 'system:test:model',
            steadVersion: '1.2.3',
          });

          ids.unshift(id);
        }

        // A later steer moves the Run on; its reports keep their message.
        const steer = await new MessagesRepository(tx).create({
          chatId: chat.id,
          role: 'user',
          senderUserId: ownerUserId,
          parts: [{ type: 'text', text: 'steer' }],
        });

        await tx
          .update(runs)
          .set({ messageId: steer.id })
          .where(eq(runs.id, run.id));

        return {
          chatId: chat.id,
          runId: run.id,
          sequence: message.seq,
          ids,
        };
      });

    return {
      ownerUserId,
      email,
      seed,
      listAll: (query: Record<string, string> = {}) =>
        request(http)
          .get('/api/v1/administration/reports')
          .query(query)
          .set('Cookie', cookie),
      makeAdministrator: () => {
        app.get(InstanceConfigService).config.adminUserIds = [ownerUserId];
      },
      list: (query: Record<string, string> = {}) =>
        request(http).get('/api/v1/reports').query(query).set('Cookie', cookie),
      remove: (id: string) =>
        request(http).delete(`/api/v1/reports/${id}`).set('Cookie', cookie),
    };
  }

  it('lists the reports of the owner newest first with their source', async () => {
    const a = await owner();
    const { chatId, sequence, ids } = await a.seed(['tool', 'model']);

    const listed = await a.list();

    expect(listed.status).toBe(200);
    expect(idsOf(listed)).toEqual(ids);
    expect(pageOf(listed).nextCursor).toBeNull();

    const { createdAt, ...latest } = pageOf(listed).items[0] ?? {};

    expect(z.iso.datetime().safeParse(createdAt).success).toBe(true);
    expect(latest).toEqual({
      id: ids[0],
      type: 'model',
      description: 'observation 1',
      modelId: 'system:test:model',
      steadVersion: '1.2.3',
      chatId,
      chatTitle: 'Reported Chat',
      messageSequence: sequence,
    });
  });

  it('pages by cursor and filters by type', async () => {
    const a = await owner();
    const { ids } = await a.seed(['tool', 'model', 'tool']);

    const first = await a.list({ limit: '2' });

    expect(idsOf(first)).toEqual(ids.slice(0, 2));
    expect(pageOf(first).nextCursor).toBe(ids[1]);
    expect(pageOf(first).counts).toEqual([
      { type: 'model', count: 1 },
      { type: 'tool', count: 2 },
    ]);

    // The cursor report itself may be gone before the next page is read.
    expect((await a.remove(ids[1] ?? '')).status).toBe(204);

    const second = await a.list({ limit: '2', before: ids[1] ?? '' });

    expect(idsOf(second)).toEqual([ids[2]]);
    expect(pageOf(second).nextCursor).toBeNull();

    const tools = await a.list({ type: 'tool' });

    expect(idsOf(tools)).toEqual([ids[0], ids[2]]);
    // The counts ignore the filter, so a client can offer the other types.
    expect(pageOf(await a.list({ type: 'other' })).counts).toEqual(
      pageOf(tools).counts,
    );

    const malformed: Array<Record<string, string>> = [
      { type: 'bug' },
      { before: 'x' },
      { limit: '0' },
    ];

    for (const query of malformed)
      expect((await a.list(query)).status).toBe(400);
  });

  it('deletes only a report of the owner', async () => {
    const a = await owner();
    const b = await owner();
    const { ids } = await a.seed(['tool']);
    const id = ids[0] ?? '';

    const foreign = pageOf(await b.list());

    expect(foreign.items).toEqual([]);
    expect(foreign.counts).toEqual([]);
    expect((await b.remove(id)).status).toBe(404);
    expect(idsOf(await a.list())).toEqual([id]);

    expect((await a.remove(id)).status).toBe(204);
    expect((await a.remove(id)).status).toBe(404);
    expect(idsOf(await a.list())).toEqual([]);
  });

  it('lists the reports of all owners for an administrator only', async () => {
    const a = await owner();
    const b = await owner();
    const administrator = await owner();
    const older = await a.seed(['configuration']);
    const newer = await b.seed(['tool']);

    const refused = await administrator.listAll();

    expect(refused.status).toBe(403);
    expect(refused.body).not.toHaveProperty('items');

    administrator.makeAdministrator();

    const listed = await administrator.listAll({ limit: '2' });
    const second = pageOf(listed).items[1];

    expect(listed.status).toBe(200);
    expect(idsOf(listed)).toEqual([newer.ids[0], older.ids[0]]);
    // Exact, so that no other column of the report or its owner gets out.
    expect({ ...second, createdAt: undefined }).toEqual({
      id: older.ids[0],
      type: 'configuration',
      description: 'observation 0',
      modelId: 'system:test:model',
      steadVersion: '1.2.3',
      createdAt: undefined,
      chatId: older.chatId,
      runId: older.runId,
      owner: { id: a.ownerUserId, name: 'Owner', email: a.email },
    });
    expect(
      pageOf(listed)
        .counts.map(({ type }) => type)
        .filter((type) => type === 'configuration' || type === 'tool'),
    ).toEqual(['configuration', 'tool']);

    const filtered = await administrator.listAll({
      type: 'configuration',
      limit: '1',
    });

    expect(idsOf(filtered)).toEqual(older.ids);

    // Administration reads; the owner routes still see only own rows.
    const id = older.ids[0] ?? '';
    expect(idsOf(await administrator.list())).toEqual([]);
    expect((await administrator.remove(id)).status).toBe(404);
    expect(idsOf(await a.list())).toEqual([id]);
    expect((await b.listAll()).status).toBe(403);
  });

  it('refuses a request without a session', async () => {
    expect((await request(http).get('/api/v1/reports')).status).toBe(401);
    expect(
      (await request(http).get('/api/v1/administration/reports')).status,
    ).toBe(401);
    expect(
      (await request(http).delete(`/api/v1/reports/${crypto.randomUUID()}`))
        .status,
    ).toBe(401);
  });
});
