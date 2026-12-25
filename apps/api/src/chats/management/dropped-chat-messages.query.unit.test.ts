import { drizzle } from 'drizzle-orm/postgres-js';
import postgres, { type Sql } from 'postgres';

import { users } from '../../db/schema';
import { TenantDbService, type Db } from '../../db/tenant-db.service';
import {
  RunEventsRepository,
  RunsRepository,
  type RunEventType,
} from '../../runs/runs-repository';
import { startMigratedPostgres } from '../../testing/migrated-postgres';
import { ChatsRepository, MessagesRepository } from '../chats-repository';
import { type DroppedChatMessage } from '../dropped-chat-message';
import { DroppedChatMessagesRepository } from './dropped-chat-messages.repository';

let container: Awaited<ReturnType<typeof startMigratedPostgres>>;
let client: Sql;
let tenantDb: TenantDbService;

beforeAll(async () => {
  container = await startMigratedPostgres();
  client = postgres(container.url, { max: 4 });
  tenantDb = new TenantDbService(drizzle({ client }));
}, 300_000);

afterAll(async () => {
  await client.end();
  await container.stop();
});

const relay = {
  kind: 'relay',
  reason: 'write_chain_limit',
  recipientChatId: crypto.randomUUID(),
  recipientTitle: 'Release planning',
} satisfies DroppedChatMessage;

const failure = {
  ...relay,
  kind: 'failure',
  reason: 'chat_not_found',
  recipientTitle: null,
} satisfies DroppedChatMessage;

/** A new owner, and what the tests store in the Chats of that owner. */
async function newOwner() {
  const ownerUserId = crypto.randomUUID();

  const as = <T>(work: (tx: Db) => Promise<T>) =>
    tenantDb.runAs(ownerUserId, work);

  await as((tx) => tx.insert(users).values({ id: ownerUserId }));

  const newChat = () =>
    as((tx) => new ChatsRepository(tx).create({ ownerUserId }));

  /** A host message, the ended Run of it, and the reply. */
  const turn = (chatId: string) =>
    as(async (tx) => {
      const messages = new MessagesRepository(tx);
      const runs = new RunsRepository(tx);

      const host = await messages.create({
        chatId,
        role: 'user',
        senderUserId: null,
        parts: [],
      });

      const { id: runId } = await runs.create({
        chatId,
        messageId: host.id,
        userId: ownerUserId,
        modelId: 'model',
      });

      await runs.markFinished(runId, ownerUserId, 'completed');

      const reply = await messages.create({
        chatId,
        role: 'assistant',
        inReplyTo: host.id,
        parts: [],
      });

      return { host, reply, runId };
    });

  const append = (
    runId: string,
    payload: Partial<DroppedChatMessage>,
    type: RunEventType = 'chat_message.dropped',
  ) => as((tx) => new RunEventsRepository(tx).append(runId, type, payload));

  const find = (
    chatId: string,
    window: Parameters<DroppedChatMessagesRepository['findForWindow']>[1],
    reader = ownerUserId,
  ) =>
    tenantDb.runAs(ownerUserId, (tx) =>
      new DroppedChatMessagesRepository(tx).findForWindow(
        { chatId, ownerUserId: reader },
        window,
      ),
    );

  return { ownerUserId, newChat, turn, append, find };
}

describe('DroppedChatMessagesRepository.findForWindow', () => {
  it('finds a Run by its message and by the reply to it', async () => {
    const owner = await newOwner();
    const { id: chatId } = await owner.newChat();
    const { host, reply, runId } = await owner.turn(chatId);
    await owner.append(runId, relay);

    const expected = [{ runId, messageId: host.id, ...relay }];
    expect(await owner.find(chatId, [host, reply])).toEqual(expected);
    expect(await owner.find(chatId, [host])).toEqual(expected);
    expect(await owner.find(chatId, [reply])).toEqual(expected);
  });

  it('keeps the order of the events and skips a payload that it cannot read', async () => {
    const owner = await newOwner();
    const { id: chatId } = await owner.newChat();
    const first = await owner.turn(chatId);
    const second = await owner.turn(chatId);
    await owner.append(second.runId, failure);
    await owner.append(first.runId, relay);
    await owner.append(first.runId, { kind: 'relay' });
    await owner.append(first.runId, relay, 'run.completed');

    expect(await owner.find(chatId, [first.host, second.host])).toEqual([
      { runId: second.runId, messageId: second.host.id, ...failure },
      { runId: first.runId, messageId: first.host.id, ...relay },
    ]);
  });

  it('finds nothing outside the window', async () => {
    const owner = await newOwner();
    const { id: chatId } = await owner.newChat();
    const { host, runId } = await owner.turn(chatId);
    const other = await owner.turn(chatId);
    await owner.append(runId, relay);

    expect(await owner.find(chatId, [other.host, other.reply])).toEqual([]);
    expect(await owner.find((await owner.newChat()).id, [host])).toEqual([]);
    expect(await owner.find(chatId, [])).toEqual([]);
    expect(await owner.find(chatId, [{ ...host, role: 'assistant' }])).toEqual(
      [],
    );
  });

  it('Another owner finds nothing', async () => {
    const owner = await newOwner();
    const { id: chatId } = await owner.newChat();
    const { host, runId } = await owner.turn(chatId);
    await owner.append(runId, relay);
    const other = await newOwner();

    // Row security refuses the identity of the other owner, and the owner
    // predicate refuses the id of the other owner.
    expect(await other.find(chatId, [host], owner.ownerUserId)).toEqual([]);
    expect(await owner.find(chatId, [host], other.ownerUserId)).toEqual([]);
  });
});
