import { drizzle } from 'drizzle-orm/postgres-js';
import postgres, { type Sql } from 'postgres';

import { ChatDeliveriesRepository } from '../../chats/chat-deliveries.repository';
import {
  ChatMessageDeliveriesRepository,
  type NewChatMessageContent,
} from '../../chats/chat-message-deliveries.repository';
import {
  ChatsRepository,
  MessagesRepository,
} from '../../chats/chats-repository';
import { users, type Run } from '../../db/schema';
import { TenantDbService, type Db } from '../../db/tenant-db.service';
import { chatDeliveryRow } from '../../testing/chat-delivery-rows';
import { startMigratedPostgres } from '../../testing/migrated-postgres';
import { RunEventsRepository, RunsRepository } from '../runs-repository';
import { finalReplyOf } from './final-reply';
import { isWriteBack, turnWroteTo, writtenTurnOf } from './written-turn';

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

/** What the tests store in one Chat of a new owner. */
async function chatB() {
  const userId = crypto.randomUUID();
  /** The sender Chat of each item. */
  const chatA = crypto.randomUUID();
  const as = <T>(work: (tx: Db) => Promise<T>) => tenantDb.runAs(userId, work);

  const { id: chatId } = await as(async (tx) => {
    await tx.insert(users).values({ id: userId });

    return new ChatsRepository(tx).create({ ownerUserId: userId, title: 'B' });
  });

  /** A user message; the host messages have no sender. */
  const message = async (sender: 'owner' | 'host') =>
    (
      await as((tx) =>
        new MessagesRepository(tx).create({
          chatId,
          role: 'user',
          senderUserId: sender === 'owner' ? userId : null,
          parts: [],
        }),
      )
    ).id;

  /** A Run that started on `messageId` and that has already ended. */
  const run = (
    messageId: string,
    input: { origin?: Run['origin']; source?: Run } = {},
  ) =>
    as(async (tx) => {
      const runs = new RunsRepository(tx);

      const { id } = await runs.create({
        chatId,
        messageId,
        userId,
        modelId: 'model',
        origin: input.origin ?? 'owner',
        ...(input.source && {
          followUpAction: 'continue' as const,
          sourceRunId: input.source.id,
        }),
      });

      await new RunEventsRepository(tx).append(id, 'run.created', {
        chatId,
        messageId,
      });

      const ended = await runs.markFinished(id, userId, 'failed');

      if (!ended) throw new Error('The Run did not end.');

      return ended;
    });

  /** An item that `taker` took on `messageId`; a joined one is in a delivery. */
  const item = (
    taker: Run,
    messageId: string,
    content: NewChatMessageContent = {
      kind: 'written',
      writeBack: false,
      body: 'round 3',
    },
    joined = false,
  ) =>
    as(async (tx) => {
      const { id } = await new ChatMessageDeliveriesRepository(
        tx,
      ).insertPending({
        chatId,
        ownerUserId: userId,
        senderChatId: chatA,
        title: null,
        sourceRun: {
          id: crypto.randomUUID(),
          permissionMode: 'default',
          writeChainId: crypto.randomUUID(),
        },
        ...content,
      });

      await new ChatDeliveriesRepository(tx).markDelivered(id, userId, {
        messageId,
        runId: taker.id,
      });

      if (joined) {
        await new RunEventsRepository(tx).append(taker.id, 'run.delivered', {
          deliveryIds: [id],
        });
      }

      return id;
    });

  /** A Run that a written message started. */
  async function started(writeBack = false) {
    const host = await message('host');
    const first = await run(host, { origin: 'agent' });
    const content = { kind: 'written', body: 'round 3', writeBack } as const;

    return { host, first, written: await item(first, host, content) };
  }

  /** The turn of `ended`, reduced to its written message and its Runs. */
  const turnOf = async (ended: Run, reader = userId) => {
    const turn = await tenantDb.runAs(reader, (tx) => writtenTurnOf(tx, ended));

    return turn && { written: turn.message.id, runIds: turn.runIds };
  };

  /** A reply that `writer` wrote to `inReplyTo`, with these parts. */
  const reply = (
    writer: Run | null,
    inReplyTo: string | null,
    parts: Array<unknown>,
  ) =>
    as((tx) =>
      new MessagesRepository(tx).create({
        chatId,
        role: 'assistant',
        inReplyTo,
        parts,
        usage: writer && { runId: writer.id },
      }),
    );

  const finalReply = (ended: Run) => as((tx) => finalReplyOf(tx, ended));

  return {
    userId,
    chatId,
    chatA,
    as,
    message,
    run,
    item,
    started,
    turnOf,
    reply,
    finalReply,
  };
}

const answersDeliveryId = crypto.randomUUID();

describe('writtenTurnOf', () => {
  it('finds the written message that started the Run', async () => {
    const b = await chatB();
    const { first, written } = await b.started();

    expect(await b.turnOf(first)).toEqual({ written, runIds: [first.id] });
  });

  it.each<NewChatMessageContent>([
    { kind: 'relay', body: 'Done', replySeq: 2, answersDeliveryId },
    { kind: 'failure', endedRunStatus: 'failed', answersDeliveryId },
  ])('finds none for a Run that a $kind started', async (content) => {
    const b = await chatB();
    const host = await b.message('host');
    const run = await b.run(host, { origin: 'agent' });
    await b.item(run, host, content);
    // A written message that joins that Run did not start it.
    await b.item(run, await b.message('host'), undefined, true);

    expect(await b.turnOf(run)).toBeUndefined();
  });

  it('finds none for a job-notice Run that a written message joined', async () => {
    const b = await chatB();
    const run = await b.run(await b.message('host'), { origin: 'agent' });
    await b.item(run, await b.message('host'), undefined, true);

    expect(await b.turnOf(run)).toBeUndefined();
  });

  it('finds none for a Run that the owner started, also with a written message', async () => {
    const b = await chatB();
    const sent = await b.message('owner');
    const run = await b.run(sent);
    await b.item(run, sent);

    expect(await b.turnOf(run)).toBeUndefined();
    expect(await b.turnOf(await b.run(sent, { source: run }))).toBeUndefined();
  });

  it('follows each follow-up Run back to the first Run', async () => {
    const b = await chatB();
    const { host, first, written } = await b.started();
    const second = await b.run(host, { source: first });
    const third = await b.run(host, { source: second });

    expect(await b.turnOf(third)).toEqual({
      written,
      runIds: [third.id, second.id, first.id],
    });
  });

  it('keeps the turn when a host message moved it', async () => {
    const b = await chatB();
    const { first, written } = await b.started();

    // A job notice at a boundary, or Continue on next candidate.
    const next = await b.run(await b.message('host'), { source: first });

    expect(await b.turnOf(next)).toEqual({
      written,
      runIds: [next.id, first.id],
    });
  });

  it('An owner steer ends the turn for a later Run, and not for the Run that it reached', async () => {
    const b = await chatB();
    const { host, first, written } = await b.started();
    const second = await b.run(host, { source: first });
    // The steer reached the second Run after its start.
    const steer = await b.message('owner');

    expect(await b.turnOf(first)).toMatchObject({ written });
    expect(await b.turnOf(second)).toMatchObject({ written });

    const onSteer = await b.run(steer, { source: second });
    expect(await b.turnOf(onSteer)).toBeUndefined();

    const later = await b.run(await b.message('host'), { source: onSteer });
    expect(await b.turnOf(later)).toBeUndefined();
  });

  it('An earlier message of the owner does not end the turn', async () => {
    const b = await chatB();
    await b.message('owner');
    const { host, first, written } = await b.started();

    expect(await b.turnOf(await b.run(host, { source: first }))).toMatchObject({
      written,
    });
  });

  it('Another owner finds no turn', async () => {
    const b = await chatB();
    const { host, first } = await b.started();
    const second = await b.run(host, { source: first });
    const other = crypto.randomUUID();

    expect(await b.turnOf(first, other)).toBeUndefined();
    expect(await b.turnOf(second, other)).toBeUndefined();
  });
});

const text = (value: string) => ({ type: 'text', text: value });

describe('isWriteBack', () => {
  /** Whether a message of `run` to Chat A, and to another Chat, is a write back. */
  const writesBack = async (
    b: Awaited<ReturnType<typeof chatB>>,
    run: Run,
  ) => ({
    toA: await b.as((tx) => isWriteBack(tx, run, b.chatA)),
    toAnother: await b.as((tx) => isWriteBack(tx, run, crypto.randomUUID())),
  });

  const only = { toA: true, toAnother: false };
  const none = { toA: false, toAnother: false };

  it('A message from a Run that a first message started is a write back', async () => {
    const b = await chatB();
    const { first } = await b.started();

    expect(await writesBack(b, first)).toEqual(only);
  });

  it('A message from a Run that a written message joined is a first message', async () => {
    const b = await chatB();
    const run = await b.run(await b.message('host'), { origin: 'agent' });
    await b.item(run, await b.message('host'), undefined, true);

    expect(await writesBack(b, run)).toEqual(none);
  });

  it('A message from a Run that a write back started is a first message', async () => {
    const b = await chatB();
    const { host, first } = await b.started(true);

    expect(await writesBack(b, first)).toEqual(none);
    expect(await writesBack(b, await b.run(host, { source: first }))).toEqual(
      none,
    );
  });

  it('A message after an owner steer in the same Run is a first message', async () => {
    const b = await chatB();
    await b.message('owner');
    const { host, first } = await b.started();
    const second = await b.run(host, { source: first });
    // An earlier message of the owner does not count.
    expect(await writesBack(b, second)).toEqual(only);

    await b.message('owner');

    expect(await writesBack(b, first)).toEqual(none);
    expect(await writesBack(b, second)).toEqual(none);
  });

  it('A message from an owner Run that took a written message is a first message', async () => {
    const b = await chatB();
    const sent = await b.message('owner');
    const run = await b.run(sent);
    await b.item(run, sent);

    expect(await writesBack(b, run)).toEqual(none);
  });

  it('A message from a follow-up Run of that turn is a write back', async () => {
    const b = await chatB();
    const { host, first } = await b.started();

    expect(await writesBack(b, await b.run(host, { source: first }))).toEqual(
      only,
    );
  });

  it('A message from another Run of the owner is a first message', async () => {
    const b = await chatB();
    // A written message reached another Run of the Chat.
    await b.started();

    expect(await writesBack(b, await b.run(await b.message('owner')))).toEqual(
      none,
    );
  });

  it.each<NewChatMessageContent>([
    { kind: 'relay', body: 'Done', replySeq: 2, answersDeliveryId },
    { kind: 'failure', endedRunStatus: 'failed', answersDeliveryId },
  ])(
    'A message from a Run that a $kind started is a first message',
    async (content) => {
      const b = await chatB();
      const host = await b.message('host');
      const run = await b.run(host, { origin: 'agent' });
      await b.item(run, host, content);

      expect(await writesBack(b, run)).toEqual(none);
    },
  );

  it('Another owner finds no write back', async () => {
    const b = await chatB();
    const { first } = await b.started();
    const reader = crypto.randomUUID();

    expect(
      await tenantDb.runAs(reader, (tx) => isWriteBack(tx, first, b.chatA)),
    ).toBe(false);
  });
});

describe('finalReplyOf', () => {
  it('The final reply used tools', async () => {
    const b = await chatB();
    const { host, first } = await b.started();

    const { seq } = await b.reply(first, host, [
      { type: 'reasoning', text: 'I think' },
      { type: 'tool-bash', toolCallId: 'c', state: 'output-available' },
      { type: 'data-context', data: { text: 'a context item' } },
      text('Done: 3 files changed'),
    ]);

    expect(await b.finalReply(first)).toEqual({
      body: 'Done: 3 files changed',
      replySeq: seq,
    });
  });

  it.each([[[]], [[text(' \n ')]], [[{ type: 'reasoning', text: 'I think' }]]])(
    'a reply without visible text is none, also after an earlier reply: %j',
    async (parts) => {
      const b = await chatB();
      const { host, first } = await b.started();
      await b.reply(first, await b.message('host'), [text('an earlier reply')]);
      await b.reply(first, host, parts);

      expect(await b.finalReply(first)).toBeUndefined();
    },
  );

  it('a last segment without a reply gives the newest reply of the Run', async () => {
    const b = await chatB();
    // The last message that reached this Run got no reply.
    const first = await b.run(await b.message('host'));
    await b.reply(first, await b.message('host'), [text('older')]);

    const { seq } = await b.reply(first, await b.message('host'), [
      text('new'),
    ]);

    // Another Run wrote later.
    const other = await b.run(await b.message('host'));
    await b.reply(other, await b.message('host'), [text('of another Run')]);

    const expected = { body: 'new', replySeq: seq };
    expect(await b.finalReply(first)).toEqual(expected);
    expect(await b.finalReply({ ...first, messageId: null })).toEqual(expected);
  });

  it.each(['another Run', 'no Run yet'])(
    'a reply that %s took over is none',
    async (writer) => {
      const b = await chatB();
      const { host, first } = await b.started();
      const second = await b.run(host, { source: first });
      await b.reply(writer === 'another Run' ? second : null, host, [
        text('x'),
      ]);

      expect(await b.finalReply(first)).toBeUndefined();
    },
  );

  it('a Run that wrote nothing has none', async () => {
    const b = await chatB();

    expect(await b.finalReply((await b.started()).first)).toBeUndefined();
  });
});

describe('ChatMessageDeliveriesRepository.hasAnswer', () => {
  const relay = {
    kind: 'relay',
    body: 'Done',
    replySeq: 2,
    answersDeliveryId,
  } as const;

  const failure = {
    kind: 'failure',
    endedRunStatus: 'failed',
    answersDeliveryId,
  } as const;

  /** What each kind finds after `stored` arrived in Chat A and was withdrawn. */
  async function answersAfter(
    stored: NewChatMessageContent,
    input: { chatId?: string; reader?: string } = {},
  ) {
    const a = await chatB();
    const sourceRunId = crypto.randomUUID();

    await a.as(async (tx) => {
      const { id } = await new ChatMessageDeliveriesRepository(
        tx,
      ).insertPending({
        chatId: a.chatId,
        ownerUserId: a.userId,
        senderChatId: crypto.randomUUID(),
        title: null,
        sourceRun: {
          id: sourceRunId,
          permissionMode: 'default',
          writeChainId: crypto.randomUUID(),
        },
        ...stored,
      });

      await new ChatDeliveriesRepository(tx).withdrawPending(
        a.chatId,
        id,
        a.userId,
      );
    });

    const chat = {
      chatId: input.chatId ?? a.chatId,
      ownerUserId: input.reader ?? a.userId,
    };

    return tenantDb.runAs(chat.ownerUserId, async (tx) => {
      const items = new ChatMessageDeliveriesRepository(tx);
      const runIds = [crypto.randomUUID(), sourceRunId];

      return {
        relay: await items.hasAnswer(chat, relay, runIds),
        failure: await items.hasAnswer(chat, failure, runIds),
        otherTurn: await items.hasAnswer(
          chat,
          { ...relay, answersDeliveryId: crypto.randomUUID() },
          [crypto.randomUUID()],
        ),
      };
    });
  }

  it.each<[NewChatMessageContent, boolean, boolean]>([
    [relay, true, false],
    [failure, false, true],
    [{ kind: 'written', writeBack: false, body: 'I wrote back' }, true, false],
  ])('$0.kind answers a relay: $1, a notice: $2', async (stored, ...found) => {
    expect(await answersAfter(stored)).toEqual({
      relay: found[0],
      failure: found[1],
      otherTurn: false,
    });
  });

  it.each([
    ['another Chat', { chatId: crypto.randomUUID() }],
    ['another owner', { reader: crypto.randomUUID() }],
  ])('%s has no answer', async (_case, input) => {
    expect(await answersAfter(relay, input)).toEqual({
      relay: false,
      failure: false,
      otherTurn: false,
    });
  });
});

describe('turnWroteTo', () => {
  const chatA = crypto.randomUUID();
  const path = `chat://${chatA}`;

  it.each([
    ['an accepted write', 'native.result', { status: 'success', path }, true],
    ['a failed write', 'native.result', { status: 'error', path }, false],
    [
      'a write to another Chat',
      'native.result',
      { status: 'success', path: `chat://${crypto.randomUUID()}` },
      false,
    ],
    ['another event', 'tool.completed', { status: 'success', path }, false],
  ] as const)('%s', async (_case, eventType, result, expected) => {
    const b = await chatB();
    const { host, first } = await b.started();
    const second = await b.run(host, { source: first });
    const later = await b.run(host);
    await b.as((tx) =>
      new RunEventsRepository(tx).append(first.id, eventType, { result }),
    );

    const wrote = async (run: Run, runIds: Array<string>, reader = b.userId) =>
      tenantDb.runAs(reader, (tx) =>
        turnWroteTo(
          tx,
          { message: chatDeliveryRow(), runIds: [run.id, ...runIds] },
          { chatId: chatA, ownerUserId: reader },
        ),
      );

    expect(await wrote(second, [first.id])).toBe(expected);
    // A Run outside the turn, and another owner.
    expect(await wrote(later, [])).toBe(false);
    expect(await wrote(first, [], crypto.randomUUID())).toBe(false);
  });
});
