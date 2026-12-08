import { drizzle } from 'drizzle-orm/postgres-js';
import type { Sql } from 'postgres';

import {
  TenantDbService,
  bindOwnerRunner,
  type Db,
} from '../db/tenant-db.service';
import { SearchIndexService } from '../search/search-index.service';
import type { SearchAdapterCall } from '../tools/search/core/search-adapter';
import type { ToolContext } from '../tools/types';
import { CHAT_SEARCH_ADAPTER } from './search-adapter/chat-search-adapter';
import { ChatsRepository, MessagesRepository } from './chats-repository';

const TEST_DB_URL = process.env['TEST_DATABASE_URL'];
const describeIfDb = TEST_DB_URL ? describe : describe.skip;

vi.setConfig({ testTimeout: 120_000 });

describeIfDb('Chat literal search over long lines', () => {
  let sqlClient: Sql;
  let db: Db;
  let tenantDb: TenantDbService;
  let userId: string;
  let chatId: string;

  beforeAll(async () => {
    const postgres = await import('postgres');
    const connect = postgres.default ?? postgres;
    const ssl = /sslmode=require/.test(TEST_DB_URL!) ? 'require' : false;
    sqlClient = connect(TEST_DB_URL!, { ssl, max: 3 });
    db = drizzle({ client: sqlClient });
    tenantDb = new TenantDbService(db);
    userId = crypto.randomUUID();
    chatId = crypto.randomUUID();
    await sqlClient`INSERT INTO users (id, name, email) VALUES (${userId}, 'S', ${`long-line-${userId}@t.com`})`;
    await tenantDb.runAs(userId, async (tx) => {
      const chats = new ChatsRepository(tx);
      await chats.createIfAbsent({ id: chatId, ownerUserId: userId });
      await new MessagesRepository(tx).create({
        chatId,
        role: 'user',
        senderUserId: userId,
        parts: [
          {
            type: 'text',
            text: [
              'E2E_EPISODIC_FIRST_LINE'.padEnd(6000, 'x'),
              'Owner evidence E2E_EPISODIC_SOURCE_MARKER: the deployment decision is preserved.'.padEnd(
                6000,
                'x',
              ),
              'E2E_EPISODIC_CONTINUATION_LINE_3'.padEnd(6000, 'x'),
            ].join('\n'),
          },
        ],
      });
    });
    await new SearchIndexService(tenantDb).reindexChat(chatId, userId);
  });

  afterAll(async () => {
    if (sqlClient) {
      await sqlClient`DELETE FROM users WHERE id = ${userId}`;
      await sqlClient.end();
    }
  });

  it('finds and returns the matching visible line', async () => {
    const context: ToolContext = {
      userId,
      chatId: crypto.randomUUID(),
      configuredCredentials: [],
      ownerDb: bindOwnerRunner(tenantDb, userId),
    };

    const call: SearchAdapterCall = {
      context,
      scope: 'chat://',
      index: 0,
      args: {
        patterns: ['E2E_EPISODIC_SOURCE_MARKER'],
        literal: true,
        ignoreCase: false,
      },
      budget: {
        files: null,
        entries: null,
        bytes: null,
        maxFileBytes: null,
        deadlineMs: 10_000,
        limit: 5,
        pageUnits: 20_000,
        fixedReserve: 0,
      },
      deadlineAt: Date.now() + 10_000,
      admission: {
        admit: () => true,
        allows: () => true,
        refused: 0,
        recordRefusals: () => {},
      },
    };

    const result = await CHAT_SEARCH_ADAPTER.produce('literal', call);

    expect(result.outcome).toBe('indexed');
    expect(result.passages[0]?.locator).toBe(`chat://${chatId}/1:L1-3`);
    expect(result.passages[0]?.content).toContain(
      'Owner evidence E2E_EPISODIC_SOURCE_MARKER: the deployment decision is preserved.',
    );
  });
});
