import type { Server } from 'node:http';

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { z } from 'zod';

import { AppModule } from '../app.module';
import { configureApp } from '../app.setup';
import { ChatsRepository, MessagesRepository } from '../chats/chats-repository';
import { createScheduleItem } from '../chats/schedule-item';
import { chatSchedules } from '../db/schema';
import { TenantDbService } from '../db/tenant-db.service';
import { InstanceConfigService } from '../instance-config/instance-config.service';
import { ModelsService } from '../models/models.service';
import { CanonicalSearchCoverageService } from '../search/canonical-search-activation.service';
import {
  FakeModelsService,
  cookieOf,
  expectRegisteredUserId,
} from '../testing/support';
import { TEST_PASSWORD } from '../testing/test-password';
import { ChatScheduleStore } from './chat-schedule-store';

if (process.env['TEST_DATABASE_URL'] === undefined)
  throw new Error('Run this suite with pnpm --filter api test:integration.');

vi.setConfig({ testTimeout: 60_000 });

const DAY = 24 * 3_600_000;
const TITLE = 'Pull requests';
const PROMPT = 'Summarize my open pull requests.';

const idOf = (response: { body: unknown }) =>
  z.object({ id: z.string() }).parse(response.body).id;

const itemsOf = (response: { body: unknown }) =>
  z
    .object({
      items: z.array(
        z.looseObject({ id: z.string(), chatId: z.string(), number: z.int() }),
      ),
    })
    .parse(response.body).items;

describe('schedule routes', () => {
  let app: INestApplication<Server>;
  let http: Server;
  let tenantDb: TenantDbService;

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CanonicalSearchCoverageService)
      .useValue({ assertReady: () => Promise.resolve() })
      .overrideProvider(ModelsService)
      .useValue(new FakeModelsService())
      .overrideProvider(InstanceConfigService)
      .useValue(new InstanceConfigService())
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
        email: `schedules-${crypto.randomUUID()}@example.com`,
        password: TEST_PASSWORD,
        name: 'Owner',
      });

    const body: unknown = registered.body;
    expectRegisteredUserId(body);

    const ownerUserId = body.user.id;
    const cookie = cookieOf(registered);

    /** A Chat with one daily schedule. */
    const scheduled = async (title = TITLE) =>
      tenantDb.runAs(ownerUserId, async (tx) => {
        const chat = await new ChatsRepository(tx).create({
          ownerUserId,
          title: `Chat of ${title}`,
        });

        const added = await new ChatScheduleStore(tx).add(
          { chatId: chat.id, ownerUserId },
          {
            title,
            prompt: PROMPT,
            at: null,
            cron: '0 8 * * *',
            timeZone: 'Europe/Madrid',
            nextAt: new Date(Date.now() + DAY / 2),
          },
        );

        if (!('schedule' in added)) throw new Error(added.status);

        return { chatId: chat.id, schedule: added.schedule };
      });

    return {
      ownerUserId,
      cookie,
      scheduled,
      list: (chatId: string) =>
        request(http)
          .get(`/api/v1/chats/${chatId}/schedules`)
          .set('Cookie', cookie),
      listAll: () =>
        request(http).get('/api/v1/schedules').set('Cookie', cookie),
      change: (id: string, change: { paused?: boolean | string | null }) =>
        request(http)
          .patch(`/api/v1/schedules/${id}`)
          .set('Cookie', cookie)
          .send(change),
      remove: (id: string) =>
        request(http).delete(`/api/v1/schedules/${id}`).set('Cookie', cookie),
      changeChat: (
        chatId: string,
        change: { archived: true } | { visibility: 'public' },
      ) =>
        request(http)
          .patch(`/api/v1/chats/${chatId}`)
          .set('Cookie', cookie)
          .send(change),
    };
  }

  it('starts nothing for the days of a pause, and goes on at the next time', async () => {
    const a = await owner();
    const { chatId, schedule } = await a.scheduled();
    const paused = await a.change(schedule.id, { paused: true });

    expect(paused.status).toBe(200);
    expect(paused.body).toMatchObject({
      id: schedule.id,
      number: 1,
      chatId,
      title: TITLE,
      prompt: PROMPT,
      at: null,
      cron: '0 8 * * *',
      timeZone: 'Europe/Madrid',
      nextAt: schedule.nextAt.toISOString(),
      problem: null,
    });
    expect(paused.body).not.toMatchObject({ pausedAt: null });

    // Two weeks later.
    await tenantDb.runAs(a.ownerUserId, (tx) =>
      tx
        .update(chatSchedules)
        .set({ nextAt: new Date(Date.now() - 14 * DAY) })
        .where(eq(chatSchedules.id, schedule.id)),
    );

    const resumed = await a.change(schedule.id, { paused: false });
    expect(resumed.status).toBe(200);

    const { nextAt } = z
      .object({ nextAt: z.string(), pausedAt: z.null() })
      .parse(resumed.body);

    expect(Date.parse(nextAt)).toBeGreaterThan(Date.now());
    expect(itemsOf(await a.list(chatId))).toMatchObject([
      { id: schedule.id, nextAt, pausedAt: null },
    ]);
  });

  it('lists the schedules of three Chats, each with its Chat', async () => {
    const a = await owner();
    const made: Array<Awaited<ReturnType<typeof a.scheduled>>> = [];

    for (const title of ['A', 'B', 'C']) made.push(await a.scheduled(title));

    const listed = itemsOf(await a.listAll());

    expect(listed).toHaveLength(3);

    for (const { chatId, schedule } of made)
      expect(listed).toContainEqual(
        expect.objectContaining({
          id: schedule.id,
          chatId,
          chatTitle: `Chat of ${schedule.title}`,
        }),
      );
  });

  it('refuses a resume in an archived Chat, and permits a pause and a delete', async () => {
    const a = await owner();
    const { chatId, schedule } = await a.scheduled();
    await a.changeChat(chatId, { archived: true });

    expect((await a.change(schedule.id, { paused: true })).status).toBe(200);

    const resumed = await a.change(schedule.id, { paused: false });
    expect(resumed.status).toBe(409);
    expect(resumed.body).toMatchObject({ code: 'archived' });
    expect(itemsOf(await a.list(chatId))).not.toMatchObject([
      { pausedAt: null },
    ]);

    expect((await a.remove(schedule.id)).status).toBe(204);
    expect(itemsOf(await a.list(chatId))).toEqual([]);
    expect((await a.remove(schedule.id)).status).toBe(404);
  });

  it('answers another owner with 404 on each route, and changes nothing', async () => {
    const a = await owner();
    const b = await owner();
    const { chatId, schedule } = await a.scheduled();

    expect((await b.list(chatId)).status).toBe(404);
    expect(itemsOf(await b.listAll())).toEqual([]);

    // A stranger learns no more than from an id that nobody has.
    for (const id of [schedule.id, crypto.randomUUID()]) {
      expect((await b.change(id, { paused: true })).status).toBe(404);
      expect((await b.remove(id)).status).toBe(404);
    }

    expect(itemsOf(await a.list(chatId))).toMatchObject([
      { id: schedule.id, pausedAt: null },
    ]);
  });

  it('refuses a request without a session, a malformed id, and a malformed body', async () => {
    const a = await owner();
    const { schedule } = await a.scheduled();

    expect((await request(http).get('/api/v1/schedules')).status).toBe(401);
    expect((await a.list('nope')).status).toBe(400);
    expect((await a.change('nope', { paused: true })).status).toBe(400);
    expect((await a.remove('nope')).status).toBe(400);

    for (const body of [{}, { paused: 'true' }, { paused: null }])
      expect((await a.change(schedule.id, body)).status).toBe(400);
  });

  it('takes the schedules of a deleted Chat with it', async () => {
    const a = await owner();
    const { chatId, schedule } = await a.scheduled();

    const deleted = await request(http)
      .delete(`/api/v1/chats/${chatId}`)
      .set('Cookie', a.cookie);

    expect(deleted.status).toBeLessThan(300);
    expect(itemsOf(await a.listAll())).toEqual([]);
    expect((await a.change(schedule.id, { paused: true })).status).toBe(404);
  });

  it('puts no schedule in a fork or a public share, and no item in what others see', async () => {
    const a = await owner();
    const b = await owner();
    const { chatId, schedule } = await a.scheduled();

    // The turn that a fire starts.
    await tenantDb.runAs(a.ownerUserId, (tx) =>
      new MessagesRepository(tx).create({
        chatId,
        role: 'user',
        senderUserId: null,
        parts: [
          createScheduleItem({
            runId: crypto.randomUUID(),
            schedule,
            plannedAt: schedule.nextAt,
            nextAt: undefined,
          }),
        ],
      }),
    );

    const ownFork = await request(http)
      .post(`/api/v1/chats/${chatId}/forks`)
      .set('Cookie', a.cookie)
      .send({});

    expect(itemsOf(await a.list(idOf(ownFork)))).toEqual([]);

    await a.changeChat(chatId, { visibility: 'public' });

    const shared = await request(http).get(`/api/v1/shared/chats/${chatId}`);
    expect(shared.status).toBe(200);

    const sharedFork = await request(http)
      .post(`/api/v1/shared/chats/${chatId}/forks`)
      .set('Cookie', b.cookie);

    const forkId = idOf(sharedFork);

    const forked = await request(http)
      .get(`/api/v1/chats/${forkId}/messages`)
      .set('Cookie', b.cookie);

    expect(forked.status).toBe(200);

    for (const response of [shared, forked])
      expect(JSON.stringify(response.body)).not.toContain(PROMPT);

    expect(itemsOf(await b.list(forkId))).toEqual([]);
    expect(itemsOf(await b.listAll())).toEqual([]);
  });
});
