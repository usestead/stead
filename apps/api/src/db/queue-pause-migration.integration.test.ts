/**
 * The data step of the `write_chains_and_queue_pause` migration: a queue that
 * is paused before the pause was stored gets it, and no other Chat does.
 *
 * Needs TEST_DATABASE_URL; run by `test:integration`.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { eq, inArray, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres, { type Sql } from 'postgres';

import { ChatDeliveriesRepository } from '../chats/chat-deliveries.repository';
import { ChatsRepository } from '../chats/chats-repository';
import { chatDeliveries, chats, runs, type RunStatus } from './schema';
import { TenantDbService } from './tenant-db.service';

const TEST_DB_URL = process.env['TEST_DATABASE_URL'];

if (TEST_DB_URL === undefined)
  throw new Error('Run this suite with pnpm --filter api test:integration.');

const migrationsDirectory = join(__dirname, 'migrations');

const directory = readdirSync(migrationsDirectory).find((name) =>
  name.endsWith('_write_chains_and_queue_pause'),
);

if (directory === undefined)
  throw new Error('The queue pause migration is missing.');

const statements = readFileSync(
  join(migrationsDirectory, directory, 'migration.sql'),
  'utf8',
)
  .split('--> statement-breakpoint')
  .map((statement) => statement.trim());

/** The data step: from the first lifted FORCE to the end of the migration. */
const dataStep = statements.slice(
  statements.findIndex((statement) => statement.includes('NO FORCE')),
);

describe('the queue pause migration', () => {
  let client: Sql;
  let tenantDb: TenantDbService;
  const owner = crypto.randomUUID();

  beforeAll(async () => {
    client = postgres(TEST_DB_URL, {
      ssl: /sslmode=require/.test(TEST_DB_URL) ? 'require' : false,
      max: 2,
    });
    tenantDb = new TenantDbService(drizzle({ client }));
    await client`INSERT INTO users (id, name, email) VALUES (${owner}, 'Q', ${`q-${owner}@t.com`})`;
  });

  afterAll(async () => {
    if (client) {
      await client`DELETE FROM users WHERE id = ${owner}`;
      await client.end();
    }
  });

  async function chatWith(
    status: RunStatus,
    item: 'pending' | 'withdrawn' | 'notice' | 'none',
  ): Promise<string> {
    return tenantDb.runAs(owner, async (tx) => {
      const chat = await new ChatsRepository(tx).create({ ownerUserId: owner });
      await tx.insert(runs).values({
        chatId: chat.id,
        userId: owner,
        modelId: 'model',
        selector: 'model',
        status,
      });

      if (item === 'none') return chat.id;

      const id = crypto.randomUUID();
      const deliveries = new ChatDeliveriesRepository(tx);
      await deliveries.insertPending({
        id,
        chatId: chat.id,
        ownerUserId: owner,
        mode: 'queue',
        parts: [],
        settings: { permissionMode: 'default' },
      });

      if (item === 'withdrawn')
        await deliveries.withdrawPending(chat.id, id, owner);

      if (item === 'notice')
        await tx
          .update(chatDeliveries)
          .set({
            producer: 'job',
            mode: 'notice',
            senderRef: crypto.randomUUID(),
          })
          .where(eq(chatDeliveries.id, id));

      return chat.id;
    });
  }

  it('pauses only a Chat with a pending owner item and no live Run', async () => {
    const paused = await chatWith('failed', 'pending');
    const alreadyPaused = await chatWith('completed', 'pending');
    const live = await chatWith('running_model', 'pending');
    const waiting = await chatWith('awaiting_jobs', 'pending');
    const withdrawn = await chatWith('failed', 'withdrawn');
    const notice = await chatWith('failed', 'notice');
    const empty = await chatWith('failed', 'none');
    const earlier = new Date('2026-12-01T00:00:00.000Z');

    await tenantDb.runAs(owner, (tx) =>
      tx
        .update(chats)
        .set({ queuePausedAt: earlier })
        .where(eq(chats.id, alreadyPaused)),
    );

    // As the migrator runs it: the table owner, with no identity.
    await client.begin(async (tx) => {
      for (const statement of dataStep) await tx.unsafe(statement);
    });

    const rows = await tenantDb.runAs(owner, (tx) =>
      tx
        .select({ id: chats.id, queuePausedAt: chats.queuePausedAt })
        .from(chats)
        .where(eq(chats.ownerUserId, owner)),
    );

    const pausedAt = new Map(rows.map((row) => [row.id, row.queuePausedAt]));

    expect(pausedAt.get(paused)).toBeInstanceOf(Date);
    expect(pausedAt.get(alreadyPaused)).toEqual(earlier);

    for (const id of [live, waiting, withdrawn, notice, empty])
      expect(pausedAt.get(id)).toBeNull();
  });

  it('leaves RLS forced on every table that it lifted', async () => {
    const tables = await tenantDb.runAsPublic((tx) =>
      tx.execute(sql`
        SELECT relname, relforcerowsecurity FROM pg_class
        WHERE ${inArray(sql`relname`, ['chats', 'chat_deliveries', 'runs'])}
        ORDER BY relname`),
    );

    expect([...tables]).toEqual([
      { relname: 'chat_deliveries', relforcerowsecurity: true },
      { relname: 'chats', relforcerowsecurity: true },
      { relname: 'runs', relforcerowsecurity: true },
    ]);
  });
});
