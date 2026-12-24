/**
 * Reports stay with their owner and their Chat (assistant-reports "Reports
 * stay with their owner"): forced RLS, the composite Chat foreign key, and the
 * fork, share, and delete paths.
 *
 * TEST_DATABASE_URL-gated; run by test:integration.
 */

import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres, { type Sql } from 'postgres';

import { ChatsRepository, MessagesRepository } from '../chats/chats-repository';
import { toSharedChatResponse } from '../chats/dto/chats.dto';
import { ChatsService } from '../chats/management/chats.service';
import { reports } from '../db/schema';
import { type Db, TenantDbService } from '../db/tenant-db.service';
import { noopQueryEmbedder } from '../testing/chat-search-query-embedder.stub';
import { noopEmbedDispatch } from '../testing/search-embed-dispatch.stub';
import { noopReindexDispatch } from '../testing/search-reindex-dispatch.stub';

const TEST_DB_URL = process.env['TEST_DATABASE_URL'];

if (TEST_DB_URL === undefined)
  throw new Error('Run this suite with pnpm --filter api test:integration.');

const DESCRIPTION = 'read refused a valid path';

function reportRow(ownerUserId: string, chatId: string) {
  return {
    id: crypto.randomUUID(),
    ownerUserId,
    chatId,
    runId: crypto.randomUUID(),
    messageId: crypto.randomUUID(),
    toolCallId: 'call-1',
    type: 'tool' as const,
    description: DESCRIPTION,
    modelId: 'system:test:model',
    steadVersion: '1.2.3',
  };
}

describe('reports isolation', () => {
  let client: Sql;
  let tenantDb: TenantDbService;
  let service: ChatsService;
  let ownerA: string;
  let ownerB: string;

  beforeAll(async () => {
    client = postgres(TEST_DB_URL, {
      ssl: /sslmode=require/.test(TEST_DB_URL) ? 'require' : false,
      max: 4,
    });
    tenantDb = new TenantDbService(drizzle({ client }));
    service = new ChatsService(
      tenantDb,
      noopReindexDispatch(),
      noopEmbedDispatch(),
      noopQueryEmbedder(),
      { archive: vi.fn() },
    );
    ownerA = crypto.randomUUID();
    ownerB = crypto.randomUUID();

    for (const id of [ownerA, ownerB])
      await client`INSERT INTO users (id, name, email) VALUES (${id}, 'R', ${`r-${id}@t.com`})`;
  });

  afterAll(async () => {
    if (client) {
      await client`DELETE FROM users WHERE id IN (${ownerA}, ${ownerB})`;
      await client.end();
    }
  });

  /** A Chat of owner A with one exchange and one report. */
  async function reportedChat(visibility: 'private' | 'public' = 'private') {
    return tenantDb.runAs(ownerA, async (tx) => {
      const chat = await new ChatsRepository(tx).create({
        ownerUserId: ownerA,
        title: 'Reported',
        visibility,
      });

      const messages = new MessagesRepository(tx);

      const user = await messages.create({
        chatId: chat.id,
        role: 'user',
        senderUserId: ownerA,
        parts: [{ type: 'text', text: 'q' }],
      });

      await messages.create({
        chatId: chat.id,
        role: 'assistant',
        parts: [
          { type: 'text', text: 'a' },
          {
            type: 'tool-report',
            toolCallId: 'call-1',
            state: 'output-available',
            input: { type: 'tool', description: DESCRIPTION },
            output: { status: 'success', id: 'report-1' },
          },
        ],
        inReplyTo: user.id,
      });

      await tx.insert(reports).values(reportRow(ownerA, chat.id));

      return chat.id;
    });
  }

  const reportsOf = (owner: string, chatId: string) =>
    tenantDb.runAs(owner, (tx) =>
      tx.select().from(reports).where(eq(reports.chatId, chatId)),
    );

  /** A transaction with the Administration marker, as `listAll` opens it. */
  const marked = <T>(fn: (tx: Db) => Promise<T>) =>
    tenantDb.runAsPublic(async (tx) => {
      await tx.execute(
        sql`select set_config('app.reports_administration', '1', true)`,
      );

      return fn(tx);
    });

  it('forces RLS on reports', async () => {
    const [table] =
      await client`SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = 'reports'`;

    expect(table).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
  });

  it('shows no report without an owner identity', async () => {
    await reportedChat();

    expect(
      await tenantDb.runAsPublic((tx) => tx.select().from(reports)),
    ).toEqual([]);
  });

  it("gives owner B no read, insert, or delete of owner A's reports", async () => {
    const chatId = await reportedChat();

    expect(await reportsOf(ownerB, chatId)).toEqual([]);

    const removed = await tenantDb.runAs(ownerB, (tx) =>
      tx.delete(reports).where(eq(reports.chatId, chatId)).returning(),
    );

    expect(removed).toEqual([]);

    const insert = (owner: string) =>
      tenantDb.runAs(ownerB, (tx) =>
        tx.insert(reports).values(reportRow(owner, chatId)),
      );

    // Owner A's row fails the policy; B's own row fails the Chat foreign key.
    await expect(insert(ownerA)).rejects.toMatchObject({
      cause: { code: '42501' },
    });
    await expect(insert(ownerB)).rejects.toMatchObject({
      cause: { code: '23503' },
    });
    expect(await reportsOf(ownerA, chatId)).toHaveLength(1);
  });

  it('admits the Administration marker for reads only, for one transaction', async () => {
    const chatA = await reportedChat();
    const report = reportRow(ownerB, chatA);

    const ofChat = eq(reports.chatId, chatA);

    expect(
      await marked((tx) => tx.select().from(reports).where(ofChat)),
    ).toHaveLength(1);
    expect(
      await marked((tx) => tx.delete(reports).where(ofChat).returning()),
    ).toEqual([]);
    expect(
      await marked((tx) =>
        tx
          .update(reports)
          .set({ description: 'changed' })
          .where(ofChat)
          .returning(),
      ),
    ).toEqual([]);
    await expect(
      marked((tx) => tx.insert(reports).values(report)),
    ).rejects.toMatchObject({ cause: { code: '42501' } });

    const withIdentity = await tenantDb.runAs(ownerB, async (tx) => {
      await tx.execute(
        sql`select set_config('app.reports_administration', '1', true)`,
      );

      return tx.select().from(reports).where(ofChat);
    });

    expect(withIdentity).toEqual([]);

    // The marker ends with its transaction: one connection, read again.
    const single = postgres(TEST_DB_URL, { max: 1 });

    try {
      const db = new TenantDbService(drizzle({ client: single }));

      const count = (isMarked: boolean) =>
        db.runAsPublic(async (tx) => {
          if (isMarked)
            await tx.execute(
              sql`select set_config('app.reports_administration', '1', true)`,
            );

          return (await tx.select().from(reports).where(ofChat)).length;
        });

      expect([await count(true), await count(false)]).toEqual([1, 0]);
    } finally {
      await single.end();
    }
  });

  it('starts an owner fork and a shared fork with no reports', async () => {
    const chatId = await reportedChat('public');
    const ownerFork = await service.forkChat(chatId, ownerA);
    const sharedFork = await service.forkSharedChat(chatId, ownerB);

    if (sharedFork === undefined) throw new Error('Expected a shared fork');

    expect(await reportsOf(ownerA, ownerFork.id)).toEqual([]);
    expect(await reportsOf(ownerB, sharedFork.id)).toEqual([]);
    expect(await reportsOf(ownerA, chatId)).toHaveLength(1);
  });

  it('shows no report in a public share', async () => {
    const shared = await service.getSharedChat(await reportedChat('public'));

    if (shared === undefined) throw new Error('Expected a public share');

    expect(
      JSON.stringify(toSharedChatResponse(shared.chat, shared.messages)),
    ).not.toContain(DESCRIPTION);
  });

  it('deletes the reports of a deleted Chat', async () => {
    const chatId = await reportedChat();

    await service.deleteChat(ownerA, chatId);

    expect(await reportsOf(ownerA, chatId)).toEqual([]);
    expect(
      await marked((tx) =>
        tx.select().from(reports).where(eq(reports.chatId, chatId)),
      ),
    ).toEqual([]);
  });
});
