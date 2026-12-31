/**
 * The unseen Run of a Chat (unseen-chat-outcomes) — real HTTP and Postgres with
 * RLS active: the derived `unseenRun` for each way a Run ends, the conditional
 * move of the seen marker, and owner isolation at the route and in the
 * datastore.
 *
 * Requires TEST_DATABASE_URL (throws without it); run by `test:integration`.
 */

import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { z } from 'zod';

import { AppModule } from '../app.module';
import { configureApp } from '../app.setup';
import { chatSeenMarkers, type RunKind } from '../db/schema';
import { TenantDbService } from '../db/tenant-db.service';
import { ModelsService } from '../models/models.service';
import { type TerminalRunStatus } from '../runs/run-status';
import { RunsRepository } from '../runs/runs-repository';
import { CanonicalSearchCoverageService } from '../search/canonical-search-activation.service';
import {
  FakeModelsService,
  cookieOf,
  expectRegisteredUserId,
} from '../testing/support';
import { TEST_PASSWORD } from '../testing/test-password';
import { ChatSeenMarkersRepository } from './chat-seen-markers.repository';
import { ChatsRepository, MessagesRepository } from './chats-repository';

if (!process.env['TEST_DATABASE_URL']) {
  throw new Error(
    'chat-seen-markers.integration.test.ts requires TEST_DATABASE_URL; run it with `pnpm --filter api test:integration`.',
  );
}

vi.setConfig({ testTimeout: 60_000 });

const listBody = z.array(
  z.object({
    id: z.string(),
    updatedAt: z.string(),
    unseenRun: z.object({ id: z.string(), outcome: z.string() }).nullable(),
  }),
);

type User = { id: string; cookie: string };

describe('chat seen markers', () => {
  let app: INestApplication<Server>;
  let http: Server;
  let tenantDb: TenantDbService;
  let a: User;
  let b: User;

  const register = async (name: string): Promise<User> => {
    const res = await request(http)
      .post('/auth/v1/register')
      .send({
        email: `seen-${name}-${randomUUID()}@example.com`,
        password: TEST_PASSWORD,
        name,
      });

    expect(res.status).toBe(201);
    const body: unknown = res.body;
    expectRegisteredUserId(body);

    return { cookie: cookieOf(res), id: body.user.id };
  };

  const newChat = async (owner: User): Promise<string> => {
    const id = randomUUID();
    await tenantDb.runAs(owner.id, (tx) =>
      new ChatsRepository(tx).createIfAbsent({
        id,
        ownerUserId: owner.id,
        title: 'Chat',
      }),
    );

    return id;
  };

  const startRun = (
    owner: User,
    chatId: string,
    kind: RunKind = 'turn',
  ): Promise<string> =>
    tenantDb.runAs(owner.id, async (tx) => {
      const message = await new MessagesRepository(tx).create({
        chatId,
        role: 'user',
        senderUserId: owner.id,
        parts: [{ type: 'text', text: 'go' }],
      });

      const run = await new RunsRepository(tx).create({
        chatId,
        messageId: kind === 'turn' ? message.id : null,
        userId: owner.id,
        modelId: 'system:openai:gpt-5.4-mini',
        kind,
      });

      return run.id;
    });

  const endRun = (owner: User, runId: string, status: TerminalRunStatus) =>
    tenantDb.runAs(owner.id, (tx) =>
      new RunsRepository(tx).markFinished(runId, owner.id, status),
    );

  const runThatEnded = async (
    owner: User,
    chatId: string,
    status: TerminalRunStatus,
    kind?: RunKind,
  ): Promise<string> => {
    const runId = await startRun(owner, chatId, kind);
    await endRun(owner, runId, status);

    return runId;
  };

  const listOf = async (owner: User) => {
    const res = await request(http)
      .get('/api/v1/chats')
      .set('Cookie', owner.cookie);

    expect(res.status).toBe(200);

    return listBody.parse(res.body);
  };

  const unseenRunOf = async (owner: User, chatId: string) =>
    (await listOf(owner)).find((chat) => chat.id === chatId)?.unseenRun;

  const markSeen = async (owner: User, chatId: string, runId: string) =>
    (
      await request(http)
        .put(`/api/v1/chats/${chatId}/seen`)
        .set('Cookie', owner.cookie)
        .send({ runId })
    ).status;

  const markersOf = (userId: string) =>
    tenantDb.runAs(userId, (tx) => tx.select().from(chatSeenMarkers));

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
    a = await register('A');
    b = await register('B');
  });

  afterAll(async () => {
    await app?.close();
  });

  describe('the unseen outcome', () => {
    it.each([
      ['completed', 'completed'],
      ['failed', 'failed'],
      ['expired', 'failed'],
    ] as const)('reads a %s Run as %s', async (status, outcome) => {
      const chatId = await newChat(a);
      const runId = await runThatEnded(a, chatId, status);

      expect(await unseenRunOf(a, chatId)).toEqual({ id: runId, outcome });
    });

    it('is null for a cancelled Run, even after an unseen one', async () => {
      const chatId = await newChat(a);
      await runThatEnded(a, chatId, 'completed');
      await runThatEnded(a, chatId, 'cancelled');

      expect(await unseenRunOf(a, chatId)).toBeNull();
    });

    it('is null for a Chat with no Run and while a newer Run is live', async () => {
      const chatId = await newChat(a);

      expect(await unseenRunOf(a, chatId)).toBeNull();
      await runThatEnded(a, chatId, 'failed');
      await startRun(a, chatId);

      expect(await unseenRunOf(a, chatId)).toBeNull();
    });

    it('skips a compaction Run', async () => {
      const chatId = await newChat(a);
      const turn = await runThatEnded(a, chatId, 'completed');

      const compaction = await runThatEnded(
        a,
        chatId,
        'completed',
        'compaction',
      );

      expect(await unseenRunOf(a, chatId)).toMatchObject({ id: turn });
      // Naming the compaction Run is accepted and changes nothing.
      expect(await markSeen(a, chatId, compaction)).toBe(204);
      expect(await unseenRunOf(a, chatId)).toMatchObject({ id: turn });
    });
  });

  describe('PUT /chats/:id/seen', () => {
    it('clears the outcome and keeps the Chat where it is in the list', async () => {
      const older = await newChat(a);
      const runId = await runThatEnded(a, older, 'completed');
      await newChat(a);
      const before = await listOf(a);

      expect(await markSeen(a, older, runId)).toBe(204);

      const after = await listOf(a);
      expect(after.find((chat) => chat.id === older)?.unseenRun).toBeNull();
      expect(after.map(({ id, updatedAt }) => [id, updatedAt])).toEqual(
        before.map(({ id, updatedAt }) => [id, updatedAt]),
      );
    });

    it('keeps a newer outcome when a late request names an older Run', async () => {
      const chatId = await newChat(a);
      const first = await runThatEnded(a, chatId, 'completed');
      const second = await runThatEnded(a, chatId, 'failed');

      expect(await markSeen(a, chatId, first)).toBe(204);
      expect(await unseenRunOf(a, chatId)).toEqual({
        id: second,
        outcome: 'failed',
      });

      // The marker does not move back either.
      expect(await markSeen(a, chatId, second)).toBe(204);
      expect(await markSeen(a, chatId, first)).toBe(204);
      expect(await unseenRunOf(a, chatId)).toBeNull();
    });

    it('keeps the newer mark when a delayed request finishes later', async () => {
      const chatId = await newChat(a);
      const first = await runThatEnded(a, chatId, 'completed');

      const late = await tenantDb.runAs(a.id, async (tx) => {
        const second = await runThatEnded(a, chatId, 'completed');
        await new ChatSeenMarkersRepository(tx).markSeen(a.id, chatId, second);
        // It waits for this transaction, so it checks after the newer mark.
        const request = { status: markSeen(a, chatId, first) };
        await vi.waitFor(async () => {
          const [row] = await tx.execute<{ waiting: number }>(
            sql`SELECT count(*)::int AS waiting FROM pg_locks WHERE locktype = 'advisory' AND NOT granted`,
          );

          expect(row?.waiting).toBe(1);
        });

        return request;
      });

      expect(await late.status).toBe(204);
      expect(await unseenRunOf(a, chatId)).toBeNull();
    });

    it('does not mark a live Run as seen in advance', async () => {
      const chatId = await newChat(a);
      const runId = await startRun(a, chatId);

      expect(await markSeen(a, chatId, runId)).toBe(204);
      await endRun(a, runId, 'failed');

      expect(await unseenRunOf(a, chatId)).toEqual({
        id: runId,
        outcome: 'failed',
      });
    });

    it('answers 400 to a malformed Run id', async () => {
      const chatId = await newChat(a);
      const runId = await runThatEnded(a, chatId, 'completed');

      expect(await markSeen(a, chatId, 'nope')).toBe(400);
      expect(await unseenRunOf(a, chatId)).toMatchObject({ id: runId });
    });
  });

  describe('owner scope', () => {
    it("answers 404 for another owner's Chat and changes nothing", async () => {
      const chatId = await newChat(a);
      const runId = await runThatEnded(a, chatId, 'completed');

      expect(await markSeen(b, chatId, runId)).toBe(404);
      expect(await unseenRunOf(a, chatId)).toMatchObject({ id: runId });
      expect(await unseenRunOf(b, chatId)).toBeUndefined();
      expect(await markersOf(b.id)).toEqual([]);
    });

    it('answers 404 for a Run of another Chat', async () => {
      const chatId = await newChat(a);
      const runId = await runThatEnded(a, chatId, 'completed');
      const otherRun = await runThatEnded(a, await newChat(a), 'completed');

      expect(await markSeen(a, chatId, otherRun)).toBe(404);
      expect(await unseenRunOf(a, chatId)).toMatchObject({ id: runId });
    });

    it('hides and protects a marker in the datastore', async () => {
      const chatId = await newChat(a);
      const runId = await runThatEnded(a, chatId, 'completed');
      await markSeen(a, chatId, runId);

      const forced = await tenantDb.runAs(a.id, (tx) =>
        tx.execute(
          sql`SELECT relforcerowsecurity AS forced FROM pg_class WHERE relname = 'chat_seen_markers'`,
        ),
      );

      expect(forced[0]).toEqual({ forced: true });

      expect(await markersOf(b.id)).toEqual([]);

      const updated = await tenantDb.runAs(b.id, (tx) =>
        tx
          .update(chatSeenMarkers)
          .set({ seenRunId: randomUUID() })
          .returning({ chatId: chatSeenMarkers.chatId }),
      );

      expect(updated).toEqual([]);

      // As A's user, and as B's user on A's Chat: both checks refuse.
      for (const userId of [a.id, b.id]) {
        await expect(
          tenantDb.runAs(b.id, (tx) =>
            tx
              .insert(chatSeenMarkers)
              .values({ userId, chatId, seenRunId: runId }),
          ),
        ).rejects.toMatchObject({ cause: { code: '42501' } });
      }

      const anonymous = await tenantDb.runAsPublic((tx) =>
        tx.select().from(chatSeenMarkers),
      );

      expect(anonymous).toEqual([]);
    });
  });
});
