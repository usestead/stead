/**
 * The pending item of a Chat-to-Chat message against Postgres: what it
 * records, the check on its fields, and owner isolation under forced RLS.
 *
 * Needs TEST_DATABASE_URL; run by `test:integration`.
 */

import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres, { type Sql } from 'postgres';

import { chatDeliveries } from '../db/schema';
import { pgErrorCode } from '../db/pg-error';
import { TenantDbService } from '../db/tenant-db.service';
import { createUser, seedRun } from '../testing/worker-harness';
import { ChatDeliveriesRepository } from './chat-deliveries.repository';
import { ChatMessageDeliveriesRepository } from './chat-message-deliveries.repository';
import { ChatsRepository } from './chats-repository';

const TEST_DB_URL = process.env['TEST_DATABASE_URL'];

if (TEST_DB_URL === undefined)
  throw new Error('Run this suite with pnpm --filter api test:integration.');

const MODEL = 'system:test:model';

describe('pending Chat-to-Chat messages', () => {
  let client: Sql;
  let tenantDb: TenantDbService;
  let ownerA = '';
  let ownerB = '';

  beforeAll(async () => {
    client = postgres(TEST_DB_URL, {
      ssl: /sslmode=require/.test(TEST_DB_URL) ? 'require' : false,
      max: 2,
    });
    const db = drizzle({ client });
    tenantDb = new TenantDbService(db);
    ownerA = await createUser(db, 'message-a');
    ownerB = await createUser(db, 'message-b');
  });

  afterAll(async () => {
    if (client) {
      await client`DELETE FROM users WHERE id IN (${ownerA}, ${ownerB})`;
      await client.end();
    }
  });

  /** Chat B with a live Run, and one message that a Run of Chat A wrote to it. */
  async function writtenMessage(body = 'Review round 3') {
    const seedOf = () =>
      seedRun({
        tenantDb,
        userId: ownerA,
        modelId: MODEL,
        permissionMode: 'default',
      });

    const sender = await seedOf();
    const recipient = await seedOf();
    const writeChainId = crypto.randomUUID();

    const item = await tenantDb.runAs(ownerA, (tx) =>
      new ChatMessageDeliveriesRepository(tx).insertPending({
        chatId: recipient.chatId,
        ownerUserId: ownerA,
        senderChatId: sender.chatId,
        kind: 'written',
        title: 'Planner',
        body,
        sourceRun: {
          id: sender.runId,
          permissionMode: 'default',
          writeChainId,
        },
      }),
    );

    return { sender, recipient, writeChainId, item };
  }

  const stored = (id: string, owner = ownerA) =>
    tenantDb.runAs(owner, (tx) =>
      new ChatDeliveriesRepository(tx).findById(id, owner),
    );

  it('A chat item names its sender Chat', async () => {
    const { sender, recipient, writeChainId, item } = await writtenMessage();

    expect(await stored(item.id)).toEqual({
      id: item.id,
      chatId: recipient.chatId,
      ownerUserId: ownerA,
      producer: 'chat',
      senderRef: sender.chatId,
      mode: 'chat',
      parts: [],
      // The permission mode of the source Run, and no selector or effort.
      settings: { permissionMode: 'default' },
      state: 'pending',
      position: item.position,
      deliveredMessageId: null,
      runId: null,
      writeChainId,
      messageKind: 'written',
      messageTitle: 'Planner',
      messageBody: 'Review round 3',
      sourceRunId: sender.runId,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
    });
  });

  it('keeps a pending message after the owner deletes the sender Chat', async () => {
    const { sender, item } = await writtenMessage();

    await tenantDb.runAs(ownerA, (tx) =>
      new ChatsRepository(tx).deleteById(sender.chatId, ownerA),
    );

    expect(await stored(item.id)).toMatchObject({
      state: 'pending',
      senderRef: sender.chatId,
      messageTitle: 'Planner',
      sourceRunId: sender.runId,
    });
  });

  it.each([
    ['another producer has mode `chat`', { producer: 'owner' as const }],
    ['a `chat` item has another mode', { mode: 'notice' as const }],
    ['a `chat` item has no sender Chat', { senderRef: null }],
    ['a `chat` item has no kind', { messageKind: null }],
    ['a `chat` item has no source Run', { sourceRunId: null }],
    ['a `chat` item has no write chain', { writeChainId: null }],
    ['a written message has no body', { messageBody: null }],
    ['a `chat` item has no permission mode', { settings: null }],
  ])('the datastore refuses an item when %s', async (_case, change) => {
    const { item } = await writtenMessage();

    const refusal = tenantDb.runAs(ownerA, (tx) =>
      tx
        .update(chatDeliveries)
        .set(change)
        .where(eq(chatDeliveries.id, item.id)),
    );

    // 23514 is `check_violation`.
    await expect(
      refusal.then(
        () => 'stored',
        (error: unknown) => pgErrorCode(error),
      ),
    ).resolves.toBe('23514');
  });

  it('locks the oldest pending message, and lists the delivered ones in order', async () => {
    const { sender, recipient, writeChainId, item } = await writtenMessage();
    const messageId = recipient.userMessage.id;

    await tenantDb.runAs(ownerA, async (tx) => {
      const messages = new ChatMessageDeliveriesRepository(tx);
      const deliveries = new ChatDeliveriesRepository(tx);

      const later = await messages.insertPending({
        chatId: recipient.chatId,
        ownerUserId: ownerA,
        senderChatId: sender.chatId,
        kind: 'written',
        title: null,
        body: 'Review round 4',
        sourceRun: {
          id: sender.runId,
          permissionMode: 'default',
          writeChainId,
        },
      });

      const firstPending = () =>
        messages.lockFirstPending(recipient.chatId, ownerA);

      expect((await firstPending())?.id).toBe(item.id);

      const delivered = { messageId, runId: recipient.runId };
      // Delivered out of order: the list still follows the order of the writes.
      await deliveries.markDelivered(later.id, ownerA, delivered);
      await deliveries.markDelivered(item.id, ownerA, delivered);

      expect(await firstPending()).toBeUndefined();
      expect(
        (
          await messages.listDeliveredFor(recipient.chatId, ownerA, messageId)
        ).map(({ id }) => id),
      ).toEqual([item.id, later.id]);
      expect(
        await messages.listDeliveredFor(
          recipient.chatId,
          ownerA,
          crypto.randomUUID(),
        ),
      ).toEqual([]);
    });
  });

  it('Another owner reads and locks no message', async () => {
    const { recipient, item } = await writtenMessage();

    await tenantDb.runAs(ownerB, async (tx) => {
      const messages = new ChatMessageDeliveriesRepository(tx);

      expect(
        await messages.lockFirstPending(recipient.chatId, ownerB),
      ).toBeUndefined();
      // The identity of the transaction decides, also when a caller names
      // the owner of the row.
      expect(
        await messages.lockFirstPending(recipient.chatId, ownerA),
      ).toBeUndefined();
    });

    const withoutIdentity = await drizzle({ client }).execute(
      sql`SELECT id FROM chat_deliveries WHERE id = ${item.id}`,
    );

    expect([...withoutIdentity]).toEqual([]);
  });

  it('Another owner cannot store a message in the Chat', async () => {
    const { sender, recipient, writeChainId } = await writtenMessage();

    const refusal = tenantDb.runAs(ownerB, (tx) =>
      new ChatMessageDeliveriesRepository(tx).insertPending({
        chatId: recipient.chatId,
        ownerUserId: ownerB,
        senderChatId: sender.chatId,
        kind: 'written',
        title: null,
        body: 'forged',
        sourceRun: {
          id: sender.runId,
          permissionMode: 'bypass',
          writeChainId,
        },
      }),
    );

    // 23503 is `foreign_key_violation`: the owner must own the Chat.
    await expect(
      refusal.then(
        () => 'stored',
        (error: unknown) => pgErrorCode(error),
      ),
    ).resolves.toBe('23503');
  });
});
