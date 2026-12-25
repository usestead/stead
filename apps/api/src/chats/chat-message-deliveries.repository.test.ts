import { drizzle } from 'drizzle-orm/postgres-js';

import { type Db } from '../db/tenant-db.service';
import { ChatMessageDeliveriesRepository } from './chat-message-deliveries.repository';

const chatId = '3f9b2ab7-8ba1-4f34-9a4e-0f6e3f6a2b10';
const senderChatId = '5a1b2ab7-8ba1-4f34-9a4e-0f6e3f6a2b11';
const sourceRunId = '6c1b2ab7-8ba1-4f34-9a4e-0f6e3f6a2b12';
const writeChainId = '7d1b2ab7-8ba1-4f34-9a4e-0f6e3f6a2b13';
const messageId = '8e1b2ab7-8ba1-4f34-9a4e-0f6e3f6a2b14';
const userId = 'user-id';

describe('ChatMessageDeliveriesRepository', () => {
  /** A repository on Drizzle's mock client, which logs what it compiled. */
  function loggingRepository() {
    const queries: Array<{ sql: string; params: Array<unknown> }> = [];

    const db: Db = drizzle.mock({
      logger: { logQuery: (sql, params) => queries.push({ sql, params }) },
    });

    return { repository: new ChatMessageDeliveriesRepository(db), queries };
  }

  /** The conditions and order of a read, without its column list. */
  const readOf = (sql: string | undefined) =>
    sql?.split(' from "chat_deliveries" where ')[1];

  /** The conditions, whose first parameter has the number `first`. */
  const messagesOfChat = (first: number) =>
    `(("chat_deliveries"."chat_id" = $${first})` +
    ` and ("chat_deliveries"."owner_user_id" = $${first + 1})` +
    ` and ("chat_deliveries"."producer" = $${first + 2})` +
    ` and ("chat_deliveries"."state" = $${first + 3})`;

  it('stores a message with its sender, its source Run, and no parts', async () => {
    const { repository, queries } = loggingRepository();

    await repository
      .insertPending({
        chatId,
        ownerUserId: userId,
        senderChatId,
        kind: 'written',
        title: 'Planner',
        body: 'Review round 3',
        sourceRun: {
          id: sourceRunId,
          permissionMode: 'read-only',
          writeChainId,
        },
      })
      .catch(() => null);

    expect(queries).toHaveLength(1);
    expect(queries[0]?.sql).toMatch(
      /^insert into "chat_deliveries" \("id", "chat_id", "owner_user_id", "producer", "sender_ref", "mode", "parts", "settings", "state", "position", "delivered_message_id", "run_id", "write_chain_id", "message_kind", "message_title", "message_body", "source_run_id", "created_at", "updated_at"\)/u,
    );
    expect(queries[0]?.params).toEqual([
      expect.stringMatching(/^[\da-f-]{36}$/u),
      chatId,
      userId,
      'chat',
      senderChatId,
      'chat',
      [],
      { permissionMode: 'read-only' },
      writeChainId,
      'written',
      'Planner',
      'Review round 3',
      sourceRunId,
    ]);
  });

  it('locks the oldest pending message of the Chat', async () => {
    const { repository, queries } = loggingRepository();

    await repository.lockFirstPending(chatId, userId).catch(() => null);

    expect(queries).toHaveLength(1);
    expect(readOf(queries[0]?.sql)).toBe(
      `${messagesOfChat(1)}) order by "chat_deliveries"."position" asc limit $5 for update`,
    );
    expect(queries[0]?.params).toEqual([chatId, userId, 'chat', 'pending', 1]);
  });

  it('lists the messages delivered to one received message, oldest first', async () => {
    const { repository, queries } = loggingRepository();

    await repository
      .listDeliveredFor(chatId, userId, messageId)
      .catch(() => null);

    expect(queries).toHaveLength(1);
    expect(readOf(queries[0]?.sql)).toBe(
      `${messagesOfChat(5)} and ("chat_deliveries"."delivered_message_id" = $9))` +
        ' order by "chat_deliveries"."position" asc',
    );
    expect(queries[0]?.params).toEqual([
      // The Run and its deliveries, both of this owner.
      userId,
      'agent',
      userId,
      'run.delivered',
      chatId,
      userId,
      'chat',
      'delivered',
      messageId,
    ]);
  });
});
