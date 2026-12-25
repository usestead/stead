/**
 * The write chain store against Postgres (chat-messaging): the one-statement
 * charge under concurrency, removal with the last holder, and "A write chain
 * belongs to one owner".
 *
 * Needs TEST_DATABASE_URL; run by `test:integration`.
 */

import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres, { type Sql } from 'postgres';

import { ChatDeliveriesRepository } from '../chats/chat-deliveries.repository';
import { ChatsRepository } from '../chats/chats-repository';
import { ChatsService } from '../chats/management/chats.service';
import { chatDeliveries, runs, writeChains } from '../db/schema';
import { TenantDbService } from '../db/tenant-db.service';
import { noopQueryEmbedder } from '../testing/chat-search-query-embedder.stub';
import { noopEmbedDispatch } from '../testing/search-embed-dispatch.stub';
import { noopReindexDispatch } from '../testing/search-reindex-dispatch.stub';
import { waitFor } from '../testing/support';
import { WriteChainsRepository } from './write-chains-repository';

const TEST_DB_URL = process.env['TEST_DATABASE_URL'];

if (TEST_DB_URL === undefined)
  throw new Error('Run this suite with pnpm --filter api test:integration.');

const MODEL = 'system:test:model';

describe('write chains', () => {
  let client: Sql;
  let tenantDb: TenantDbService;
  let chats: ChatsService;
  const ownerA = crypto.randomUUID();
  const ownerB = crypto.randomUUID();

  beforeAll(async () => {
    client = postgres(TEST_DB_URL, {
      ssl: /sslmode=require/.test(TEST_DB_URL) ? 'require' : false,
      max: 4,
    });
    tenantDb = new TenantDbService(drizzle({ client }));
    chats = new ChatsService(
      tenantDb,
      noopReindexDispatch(),
      noopEmbedDispatch(),
      noopQueryEmbedder(),
      { archive: vi.fn() },
    );

    for (const id of [ownerA, ownerB])
      await client`INSERT INTO users (id, name, email) VALUES (${id}, 'W', ${`w-${id}@t.com`})`;
  });

  afterAll(async () => {
    if (client) {
      await client`DELETE FROM users WHERE id IN (${ownerA}, ${ownerB})`;
      await client.end();
    }
  });

  const charge = (
    chainId: string,
    limit: number | null = null,
    owner = ownerA,
  ) =>
    tenantDb.runAs(owner, (tx) =>
      new WriteChainsRepository(tx).charge(chainId, owner, limit),
    );

  const countOf = (chainId: string, owner = ownerA) =>
    tenantDb.runAs(owner, async (tx) => {
      const [row] = await tx
        .select({ count: writeChains.count })
        .from(writeChains)
        .where(eq(writeChains.id, chainId));

      return row?.count;
    });

  /**
   * Two charges of one chain that overlap: the first keeps its transaction
   * open until the second waits on the row lock the first holds.
   */
  async function overlappingCharges(chainId: string, limit: number | null) {
    let second: Promise<number | undefined> | undefined;

    const first = await tenantDb.runAs(ownerA, async (tx) => {
      const count = await new WriteChainsRepository(tx).charge(
        chainId,
        ownerA,
        limit,
      );

      second = charge(chainId, limit);
      await waitFor(
        async () => {
          const waiting = await client`
            SELECT 1 FROM pg_stat_activity
            WHERE wait_event_type = 'Lock' AND datname = current_database()
              AND query LIKE 'insert into "write_chains"%'`;

          return waiting.length > 0 ? true : undefined;
        },
        10_000,
        'the second charge to wait on the first',
      );

      return count;
    });

    return [first, await second];
  }

  async function chatWithRunOn(chainId: string): Promise<string> {
    return tenantDb.runAs(ownerA, async (tx) => {
      const chat = await new ChatsRepository(tx).create({
        ownerUserId: ownerA,
        title: 'Chain',
      });

      await tx.insert(runs).values({
        chatId: chat.id,
        userId: ownerA,
        modelId: MODEL,
        selector: MODEL,
        status: 'completed',
        writeChainId: chainId,
      });

      return chat.id;
    });
  }

  it('counts two parallel first charges of one chain', async () => {
    const chainId = crypto.randomUUID();

    expect(await overlappingCharges(chainId, null)).toEqual([1, 2]);
    expect(await countOf(chainId)).toBe(2);
  });

  it('lets exactly one of two charges take the last place', async () => {
    const chainId = crypto.randomUUID();
    await charge(chainId);
    await charge(chainId);

    expect(await overlappingCharges(chainId, 3)).toEqual([3, undefined]);
    expect(await countOf(chainId)).toBe(3);
  });

  it('refuses at a limit lowered below the count, and refuses nothing without a limit', async () => {
    const chainId = crypto.randomUUID();

    for (let index = 0; index < 3; index += 1) await charge(chainId);

    expect(await charge(chainId, 2)).toBeUndefined();
    expect(await countOf(chainId)).toBe(3);
    expect(await charge(chainId, null)).toBe(4);
  });

  it('gives each Run a chain of its own by default', async () => {
    const ids = await tenantDb.runAs(ownerA, async (tx) => {
      const chat = await new ChatsRepository(tx).create({
        ownerUserId: ownerA,
      });

      const row = {
        chatId: chat.id,
        userId: ownerA,
        modelId: MODEL,
        selector: MODEL,
        status: 'completed' as const,
      };

      return tx
        .insert(runs)
        .values([row, row])
        .returning({ writeChainId: runs.writeChainId });
    });

    expect(new Set(ids.map(({ writeChainId }) => writeChainId)).size).toBe(2);
  });

  it('keeps a chain while another Run holds it, and removes it with the last one', async () => {
    const chainId = crypto.randomUUID();
    const chatA = await chatWithRunOn(chainId);
    const chatB = await chatWithRunOn(chainId);
    await charge(chainId);

    expect(await chats.deleteChat(ownerA, chatA)).toBe(true);
    expect(await charge(chainId)).toBe(2);

    expect(await chats.deleteChat(ownerA, chatB)).toBe(true);
    expect(await countOf(chainId)).toBeUndefined();
  });

  it('keeps a chain while a pending item of another Chat holds it', async () => {
    const chainId = crypto.randomUUID();
    const chatA = await chatWithRunOn(chainId);
    const chatB = await chatWithRunOn(crypto.randomUUID());
    const itemId = crypto.randomUUID();
    await charge(chainId);
    await tenantDb.runAs(ownerA, async (tx) => {
      await new ChatDeliveriesRepository(tx).insertPending({
        id: itemId,
        chatId: chatB,
        ownerUserId: ownerA,
        mode: 'queue',
        parts: [],
        settings: { permissionMode: 'default' },
      });
      await tx
        .update(chatDeliveries)
        .set({ writeChainId: chainId })
        .where(eq(chatDeliveries.id, itemId));
    });

    await chats.deleteChat(ownerA, chatA);
    expect(await countOf(chainId)).toBe(1);

    await chats.deleteChat(ownerA, chatB);
    expect(await countOf(chainId)).toBeUndefined();
  });

  describe('A write chain belongs to one owner', () => {
    it('forces RLS on write_chains', async () => {
      const [table] =
        await client`SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = 'write_chains'`;

      expect(table).toEqual({
        relrowsecurity: true,
        relforcerowsecurity: true,
      });
    });

    it('Another owner reads no write chain, and cannot charge or remove it', async () => {
      const chainId = crypto.randomUUID();
      await charge(chainId);

      expect(
        await tenantDb.runAs(ownerB, (tx) => tx.select().from(writeChains)),
      ).toEqual([]);
      await expect(charge(chainId, null, ownerB)).rejects.toMatchObject({
        cause: { code: '42501' },
      });
      // B's transaction that names A as the owner is refused as well.
      await expect(
        tenantDb.runAs(ownerB, (tx) =>
          new WriteChainsRepository(tx).charge(
            crypto.randomUUID(),
            ownerA,
            null,
          ),
        ),
      ).rejects.toMatchObject({ cause: { code: '42501' } });
      // The chain has no holder, so only the policy keeps B from removing it.
      await tenantDb.runAs(ownerB, (tx) =>
        new WriteChainsRepository(tx).deleteUnheld(ownerA),
      );

      expect(await countOf(chainId)).toBe(1);
    });

    it('A transaction without an identity reads nothing', async () => {
      await charge(crypto.randomUUID());

      expect(
        await tenantDb.runAsPublic((tx) => tx.select().from(writeChains)),
      ).toEqual([]);
      expect(await client`SELECT id FROM write_chains`).toEqual([]);
    });
  });
});
