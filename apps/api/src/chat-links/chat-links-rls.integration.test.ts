/**
 * Chat links stay with their owner and their Chat (chat-links "Links stay with
 * their owner and their Chat"): forced RLS, the composite Chat foreign key, and
 * the fork and share paths, none of which copies or shows a link record.
 *
 * TEST_DATABASE_URL-gated; run by test:integration.
 */

import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres, { type Sql } from 'postgres';

import { ChatsRepository, MessagesRepository } from '../chats/chats-repository';
import { toSharedChatResponse } from '../chats/dto/chats.dto';
import { ChatsService } from '../chats/management/chats.service';
import { chatLinks } from '../db/schema';
import { TenantDbService } from '../db/tenant-db.service';
import { noopQueryEmbedder } from '../testing/chat-search-query-embedder.stub';
import { noopEmbedDispatch } from '../testing/search-embed-dispatch.stub';
import { noopReindexDispatch } from '../testing/search-reindex-dispatch.stub';

const TEST_DB_URL = process.env['TEST_DATABASE_URL'];

if (TEST_DB_URL === undefined)
  throw new Error('Run this suite with pnpm --filter api test:integration.');

const PR = 'https://github.com/usestead/stead/pull/7';

describe('chat_links isolation', () => {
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
      await client`INSERT INTO users (id, name, email) VALUES (${id}, 'L', ${`l-${id}@t.com`})`;
  });

  afterAll(async () => {
    if (client) {
      await client`DELETE FROM users WHERE id IN (${ownerA}, ${ownerB})`;
      await client.end();
    }
  });

  /** A Chat of owner A with one exchange and two links. */
  async function linkedChat(visibility: 'private' | 'public' = 'private') {
    return tenantDb.runAs(ownerA, async (tx) => {
      const chat = await new ChatsRepository(tx).create({
        ownerUserId: ownerA,
        title: 'Linked',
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
        parts: [{ type: 'text', text: 'a' }],
        inReplyTo: user.id,
      });

      await tx.insert(chatLinks).values(
        [PR, `${PR.slice(0, -1)}8`].map((url) => ({
          ownerUserId: ownerA,
          chatId: chat.id,
          url,
          linkKey: url,
          origin: 'tool' as const,
          runId: crypto.randomUUID(),
        })),
      );

      return chat.id;
    });
  }

  const linksOf = (owner: string, chatId: string) =>
    tenantDb.runAs(owner, (tx) =>
      tx.select().from(chatLinks).where(eq(chatLinks.chatId, chatId)),
    );

  it('runs as a role that RLS binds, with FORCE on chat_links', async () => {
    const [role] =
      await client`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`;

    const [table] =
      await client`SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = 'chat_links'`;

    expect(role).toEqual({ rolsuper: false, rolbypassrls: false });
    expect(table).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
  });

  it('shows no link without an owner identity', async () => {
    await linkedChat();

    expect(
      await tenantDb.runAsPublic((tx) => tx.select().from(chatLinks)),
    ).toEqual([]);
  });

  it("gives owner B no read, insert, or delete of owner A's links", async () => {
    const chatId = await linkedChat();

    expect(await linksOf(ownerB, chatId)).toEqual([]);

    const removed = await tenantDb.runAs(ownerB, (tx) =>
      tx.delete(chatLinks).where(eq(chatLinks.chatId, chatId)).returning(),
    );

    expect(removed).toEqual([]);
    expect(await linksOf(ownerA, chatId)).toHaveLength(2);

    const insert = (owner: string) =>
      tenantDb.runAs(ownerB, (tx) =>
        tx.insert(chatLinks).values({
          ownerUserId: owner,
          chatId,
          url: `${PR.slice(0, -1)}9`,
          linkKey: `${PR.slice(0, -1)}9`,
          origin: 'owner',
        }),
      );

    // Owner A's row fails the policy; B's own row fails the Chat foreign key.
    await expect(insert(ownerA)).rejects.toMatchObject({
      cause: { code: '42501' },
    });
    await expect(insert(ownerB)).rejects.toMatchObject({
      cause: { code: '23503' },
    });
    expect(await linksOf(ownerA, chatId)).toHaveLength(2);
  });

  it('starts an owner fork with no links and keeps the source links', async () => {
    const chatId = await linkedChat();

    const fork = await service.forkChat(chatId, ownerA);

    expect(await linksOf(ownerA, fork.id)).toEqual([]);
    expect(await linksOf(ownerA, chatId)).toHaveLength(2);
  });

  it('shows no link record in a public share', async () => {
    const chatId = await linkedChat('public');

    const shared = await service.getSharedChat(chatId);

    if (shared === undefined) throw new Error('Expected a public share');

    const body = JSON.stringify(
      toSharedChatResponse(shared.chat, shared.messages),
    );

    expect(body).not.toContain('github.com');
  });

  it('starts a shared fork with no links', async () => {
    const chatId = await linkedChat('public');

    const fork = await service.forkSharedChat(chatId, ownerB);

    if (fork === undefined) throw new Error('Expected a shared fork');

    expect(await linksOf(ownerB, fork.id)).toEqual([]);
    expect(await linksOf(ownerA, chatId)).toHaveLength(2);
  });

  it('deletes the links of a deleted Chat', async () => {
    const chatId = await linkedChat();

    await service.deleteChat(ownerA, chatId);

    expect(await linksOf(ownerA, chatId)).toEqual([]);
  });
});
