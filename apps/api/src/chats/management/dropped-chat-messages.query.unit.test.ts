import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres, { type Sql } from 'postgres';

import { messages, runs, users } from '../../db/schema';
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

  /** A host message, the ended Run of it, and the reply that `writer` wrote. */
  const turn = (
    chatId: string,
    options: { writer?: string | null; origin?: 'owner' | 'agent' } = {},
  ) =>
    as(async (tx) => {
      const repository = new MessagesRepository(tx);
      const runsRepository = new RunsRepository(tx);

      const host = await repository.create({
        chatId,
        role: 'user',
        senderUserId: null,
        parts: [],
      });

      const { id: runId } = await runsRepository.create({
        chatId,
        messageId: host.id,
        userId: ownerUserId,
        modelId: 'model',
        origin: options.origin ?? 'agent',
      });

      await runsRepository.markFinished(runId, ownerUserId, 'completed');

      const reply = await repository.create({
        chatId,
        role: 'assistant',
        inReplyTo: host.id,
        parts: [],
        usage:
          options.writer === null ? null : { runId: options.writer ?? runId },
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

  const remove = (messageId: string) =>
    as((tx) => tx.delete(messages).where(eq(messages.id, messageId)));

  /** A monitor notice moves the Run to a host message that gets no reply. */
  const moveToNotice = (chatId: string, runId: string) =>
    as(async (tx) => {
      const notice = await new MessagesRepository(tx).create({
        chatId,
        role: 'user',
        senderUserId: null,
        parts: [],
      });

      await tx
        .update(runs)
        .set({ messageId: notice.id })
        .where(eq(runs.id, runId));

      return notice;
    });

  const moveTo = (runId: string, messageId: string) =>
    as((tx) => tx.update(runs).set({ messageId }).where(eq(runs.id, runId)));

  return {
    ownerUserId,
    newChat,
    turn,
    append,
    remove,
    moveTo,
    moveToNotice,
    find,
  };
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

  it.each([
    ['another Run', crypto.randomUUID()],
    ['no Run yet', null],
  ])(
    'leaves out a relay whose reply %s took over, and keeps a failure notice',
    async (_case, writer) => {
      const owner = await newOwner();
      const { id: chatId } = await owner.newChat();
      const { host, runId } = await owner.turn(chatId, { writer });
      await owner.append(runId, relay);
      await owner.append(runId, failure);

      expect(await owner.find(chatId, [host])).toEqual([
        { runId, messageId: host.id, ...failure },
      ]);
    },
  );

  it('keeps a relay when the last message of the Run has no reply', async () => {
    const owner = await newOwner();
    const { id: chatId } = await owner.newChat();
    const { host, reply, runId } = await owner.turn(chatId);
    await owner.remove(reply.id);
    await owner.append(runId, relay);

    expect(await owner.find(chatId, [host])).toMatchObject([relay]);
  });

  it('finds a Run by its newest reply when its last message has none', async () => {
    const owner = await newOwner();
    const { id: chatId } = await owner.newChat();
    const { host, reply, runId } = await owner.turn(chatId);
    const notice = await owner.moveToNotice(chatId, runId);
    await owner.append(runId, relay);

    const expected = [{ runId, messageId: notice.id, ...relay }];
    expect(await owner.find(chatId, [notice])).toEqual(expected);
    expect(await owner.find(chatId, [host, reply])).toEqual(expected);
    expect(await owner.find(chatId, [host, reply, notice])).toEqual(expected);
    // A usage without a Run id must not fail the read of the history.
    expect(
      await owner.find(chatId, [{ ...reply, usage: { runId: 'legacy' } }]),
    ).toEqual([]);
  });

  it('leaves an earlier reply alone when the last message has its own', async () => {
    const owner = await newOwner();
    const { id: chatId } = await owner.newChat();
    const { host, reply, runId } = await owner.turn(chatId);
    const last = await owner.turn(chatId, { writer: runId });
    await owner.moveTo(runId, last.host.id);
    await owner.append(runId, relay);

    expect(await owner.find(chatId, [host, reply])).toEqual([]);
    expect(await owner.find(chatId, [last.reply])).toHaveLength(1);
  });

  it('reads no event of a Run that the owner started with a message', async () => {
    const owner = await newOwner();
    const { id: chatId } = await owner.newChat();
    const { host, runId } = await owner.turn(chatId, { origin: 'owner' });
    await owner.append(runId, relay);

    expect(await owner.find(chatId, [host])).toEqual([]);
  });

  it('finds nothing outside the window', async () => {
    const owner = await newOwner();
    const { id: chatId } = await owner.newChat();
    const { host, runId } = await owner.turn(chatId);
    const other = await owner.turn(chatId);
    await owner.append(runId, relay);

    expect(await owner.find(chatId, [host])).toHaveLength(1);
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

    expect(await owner.find(chatId, [host])).toHaveLength(1);

    // Row security refuses the identity of the other owner, and the owner
    // predicate refuses the id of the other owner.
    expect(await other.find(chatId, [host], owner.ownerUserId)).toEqual([]);
    expect(await owner.find(chatId, [host], other.ownerUserId)).toEqual([]);
  });
});
