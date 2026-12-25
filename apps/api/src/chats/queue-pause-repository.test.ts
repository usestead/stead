import { drizzle } from 'drizzle-orm/postgres-js';

import { type Db } from '../db/tenant-db.service';
import { QueuePauseRepository } from './queue-pause-repository';

const chatId = '3f9b2ab7-8ba1-4f34-9a4e-0f6e3f6a2b10';
const userId = 'user-id';

describe('QueuePauseRepository', () => {
  /** A repository on Drizzle's mock client, which logs what it compiled. */
  function loggingRepository() {
    const queries: Array<{ sql: string; params: Array<unknown> }> = [];

    const db: Db = drizzle.mock({
      logger: { logQuery: (sql, params) => queries.push({ sql, params }) },
    });

    return { repository: new QueuePauseRepository(db), queries };
  }

  it('pauses an unpaused queue only while an owner item is pending', async () => {
    const { repository, queries } = loggingRepository();

    await repository.pause(chatId, userId).catch(() => null);

    expect(queries).toEqual([
      {
        sql:
          'update "chats" set "queue_paused_at" = $1' +
          ' where (("chats"."id" = $2) and ("chats"."owner_user_id" = $3)' +
          ' and (("chats"."queue_paused_at" is null))' +
          ' and (exists (select "id" from "chat_deliveries"' +
          ' where (("chat_deliveries"."chat_id" = $4)' +
          ' and ("chat_deliveries"."owner_user_id" = $5)' +
          ' and ("chat_deliveries"."state" = $6)' +
          ' and ("chat_deliveries"."producer" = $7)))))',
        params: [
          expect.any(String),
          chatId,
          userId,
          chatId,
          userId,
          'pending',
          'owner',
        ],
      },
    ]);
  });

  it('clears the pause of a paused queue only', async () => {
    const { repository, queries } = loggingRepository();

    await repository.clear(chatId, userId).catch(() => null);

    expect(queries).toEqual([
      {
        sql:
          'update "chats" set "queue_paused_at" = $1' +
          ' where (("chats"."id" = $2) and ("chats"."owner_user_id" = $3)' +
          ' and (("chats"."queue_paused_at" is not null)))',
        params: [null, chatId, userId],
      },
    ]);
  });
});
