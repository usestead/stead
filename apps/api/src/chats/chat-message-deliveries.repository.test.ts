import { drizzle } from 'drizzle-orm/postgres-js';
import { type Sql } from 'postgres';

import { type Chat, type Message, type Run } from '../db/schema';
import { type Db } from '../db/tenant-db.service';
import { asDouble } from '../testing/support';
import { ChatDeliveriesRepository } from './chat-deliveries.repository';
import { ChatMessageDeliveriesRepository } from './chat-message-deliveries.repository';
import { ChatsRepository, MessagesRepository } from './chats-repository';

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
        writeBack: false,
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
      /^insert into "chat_deliveries" \("id", "chat_id", "owner_user_id", "producer", "sender_ref", "mode", "parts", "settings", "state", "position", "delivered_message_id", "run_id", "write_chain_id", "message_kind", "message_title", "message_body", "source_run_id", "write_back", "answers_delivery_id", "reply_seq", "ended_run_status", "created_at", "updated_at"\)/u,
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
      false,
    ]);
  });

  it.each([
    [
      'the reply and its sequence of a fallback relay',
      {
        kind: 'relay' as const,
        // Postgres rejects U+0000.
        body: 'Done\0.',
        answersDeliveryId: messageId,
        replySeq: 7,
      },
      ['relay', 'Planner', 'Done\uFFFD.', sourceRunId, messageId, 7],
    ],
    [
      'the status and no body of a failure notice',
      {
        kind: 'failure' as const,
        answersDeliveryId: messageId,
        endedRunStatus: 'expired' as const,
      },
      ['failure', 'Planner', sourceRunId, messageId, 'expired'],
    ],
  ])('stores %s', async (_case, content, columns) => {
    const { repository, queries } = loggingRepository();

    await repository
      .insertPending({
        ...content,
        chatId,
        ownerUserId: userId,
        senderChatId,
        title: 'Planner',
        sourceRun: { id: sourceRunId, permissionMode: 'default', writeChainId },
      })
      .catch(() => null);

    // The columns that no kind sets differ only as `default` in the statement.
    expect(queries[0]?.params.slice(9)).toEqual(columns);
  });

  describe('the explicit owner predicate', () => {
    const run = asDouble<Run>({
      id: sourceRunId,
      chatId,
      userId,
      kind: 'turn',
      permissionMode: 'default',
      messageId,
    });

    beforeEach(() => {
      vi.spyOn(ChatsRepository.prototype, 'lock').mockResolvedValue(
        asDouble<Chat>({ id: chatId }),
      );
      vi.spyOn(MessagesRepository.prototype, 'findById').mockResolvedValue(
        asDouble<Message>({ parts: [] }),
      );
    });

    afterEach(() => vi.restoreAllMocks());

    /** The parameters that the last query of `work` binds to an owner column. */
    async function ownersOf(
      work: (db: Db) => Promise<void>,
    ): Promise<Record<string, string>> {
      const queries: Array<{ sql: string; params: Array<unknown> }> = [];

      const rows = Object.assign(Promise.resolve([]), {
        values: () => Promise.resolve([]),
      });

      // Every read finds nothing, so a method goes on to its write.
      const db: Db = drizzle({
        client: asDouble<Sql>({
          options: asDouble<Sql['options']>({ parsers: {}, serializers: {} }),
          unsafe: asDouble<Sql['unsafe']>(() => rows),
        }),
        logger: { logQuery: (sql, params) => queries.push({ sql, params }) },
      });

      await work(db);
      const { sql = '', params = [] } = queries.at(-1) ?? {};

      return Object.fromEntries(
        [
          ...sql.matchAll(/"(\w+)"\."(?:owner_user_id|user_id)" = \$(\d+)/gu),
        ].map(([, table, position]) => [
          table,
          String(params[Number(position) - 1]),
        ]),
      );
    }

    it('names the owner of the items and of the older items that a boundary reads', async () => {
      expect(
        await ownersOf(async (db) => {
          await new ChatDeliveriesRepository(db).lockPendingBoundary(run);
        }),
      ).toEqual({ chat_deliveries: userId, up_to: userId });
    });

    it('names the owner of the items that an owner start takes', async () => {
      expect(
        await ownersOf((db) =>
          new ChatMessageDeliveriesRepository(db).deliverEligible(
            run,
            messageId,
          ),
        ),
      ).toEqual({ chat_deliveries: userId, up_to: userId });
    });

    it('names the owner of the items that a signal looks for', async () => {
      expect(
        await ownersOf(async (db) => {
          await new ChatMessageDeliveriesRepository(db).hasEligible(
            run,
            messageId,
          );
        }),
      ).toEqual({ chat_deliveries: userId, up_to: userId });
    });

    it('names the owner of the item that a withdrawal changes', async () => {
      expect(
        await ownersOf(async (db) => {
          await new ChatDeliveriesRepository(db).withdrawPending(
            chatId,
            messageId,
            userId,
          );
        }),
      ).toEqual({ chat_deliveries: userId });
    });

    it('names the owner of the items that move with a turn', async () => {
      expect(
        await ownersOf((db) =>
          new ChatMessageDeliveriesRepository(db).moveUnsent(
            run,
            messageId,
            senderChatId,
          ),
        ),
      ).toEqual({ chat_deliveries: userId });
    });

    it('names the owner of the items that return and of their Run', async () => {
      expect(
        await ownersOf((db) =>
          new ChatDeliveriesRepository(db).returnUndispatchedItems(run),
        ),
      ).toEqual({ chat_deliveries: userId, runs: userId });
    });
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
