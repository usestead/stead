import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres, { type Sql } from 'postgres';

import {
  chatDeliveries,
  messages as storedMessages,
  users,
  type Run,
} from '../../db/schema';
import { type PermissionMode } from '../../db/schema/permission-mode';
import { TenantDbService } from '../../db/tenant-db.service';
import { startMigratedPostgres } from '../../testing/migrated-postgres';
import { ChatDeliveriesRepository } from '../chat-deliveries.repository';
import { createChatMessageItem } from '../chat-message-item';
import { ChatMessageDeliveriesRepository } from '../chat-message-deliveries.repository';
import { ChatsRepository, MessagesRepository } from '../chats-repository';
import { type BoundaryRun } from './boundary-items';
import {
  RunEventsRepository,
  RunsRepository,
  type RunEventType,
} from '../../runs/runs-repository';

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

async function createOwner(): Promise<string> {
  const id = crypto.randomUUID();
  await tenantDb.runAs(id, (tx) => tx.insert(users).values({ id }));

  return id;
}

type ChatRun = BoundaryRun & { runId: string };

/** A Chat of a new owner with one live Run. */
async function chatWithRun(
  permissionMode: PermissionMode,
  kind: BoundaryRun['kind'] = 'turn',
): Promise<ChatRun> {
  const userId = await createOwner();

  return tenantDb.runAs(userId, async (tx) => {
    const chat = await new ChatsRepository(tx).create({
      ownerUserId: userId,
      title: 'Recipient',
    });

    const run = await new RunsRepository(tx).create({
      chatId: chat.id,
      messageId: null,
      kind: 'compaction',
      userId,
      modelId: 'model',
      permissionMode,
    });

    return { chatId: chat.id, userId, kind, permissionMode, runId: run.id };
  });
}

/** A pending message in the Chat of `run`, from a Run with the mode `source`. */
async function message(
  run: Pick<ChatRun, 'chatId' | 'userId'>,
  source: PermissionMode,
): Promise<string> {
  const item = await tenantDb.runAs(run.userId, (tx) =>
    new ChatMessageDeliveriesRepository(tx).insertPending({
      chatId: run.chatId,
      ownerUserId: run.userId,
      senderChatId: crypto.randomUUID(),
      kind: 'written',
      writeBack: false,
      title: null,
      body: source,
      sourceRun: {
        id: crypto.randomUUID(),
        permissionMode: source,
        writeChainId: crypto.randomUUID(),
      },
    }),
  );

  return item.id;
}

const update = (
  run: ChatRun,
  id: string,
  set: Partial<typeof chatDeliveries.$inferInsert>,
) =>
  tenantDb.runAs(run.userId, (tx) =>
    tx.update(chatDeliveries).set(set).where(eq(chatDeliveries.id, id)),
  );

/** What each read of a live Run finds, under the identity `as`. */
const readsOf = (run: ChatRun, as = run.userId) =>
  tenantDb.runAs(as, async (tx) => {
    const deliveries = new ChatDeliveriesRepository(tx);

    return {
      boundary: (await deliveries.lockPendingBoundary(run)).map(({ id }) => id),
      pending: await deliveries.hasPendingSteering(run),
      stepEnd: await deliveries.stepEndSignal(run),
    };
  });

/** Whether `run` can take the message `id`, or any pending one without an id. */
const hasEligible = (run: ChatRun, id?: string, as = run.userId) =>
  tenantDb.runAs(as, (tx) =>
    new ChatMessageDeliveriesRepository(tx).hasEligible(run, id),
  );

/** The messages that a user message of the owner takes when it starts `run`. */
const takenAtStart = (run: ChatRun, as = run.userId) =>
  tenantDb.runAs(as, async (tx) => {
    const messages = new ChatMessageDeliveriesRepository(tx);
    const messageId = crypto.randomUUID();
    await messages.deliverEligible({ ...run, id: run.runId }, messageId);

    const taken = await messages.listDeliveredFor(
      run.chatId,
      run.userId,
      messageId,
    );

    return taken.map(({ item }) => {
      expect(item.runId).toBe(run.runId);

      return item.id;
    });
  });

const taken = (...boundary: Array<string>) => ({
  boundary,
  pending: true,
  stepEnd: 'delivery',
});

const nothing = { boundary: [], pending: false, stepEnd: undefined };

describe('the items that a live Run takes', () => {
  it.each<[source: PermissionMode, run: PermissionMode, eligible: boolean]>([
    ['read-only', 'read-only', true],
    ['read-only', 'default', false],
    ['read-only', 'bypass', false],
    ['default', 'read-only', true],
    ['default', 'default', true],
    ['default', 'bypass', false],
    ['bypass', 'read-only', true],
    ['bypass', 'default', true],
    ['bypass', 'bypass', true],
  ])(
    'a message of a %s Run for a live %s Run: eligible %s',
    async (source, mode, eligible) => {
      const run = await chatWithRun(mode);
      const id = await message(run, source);

      expect(await readsOf(run)).toEqual(eligible ? taken(id) : nothing);
      expect(await takenAtStart(run)).toEqual(eligible ? [id] : []);
    },
  );

  it('A compaction Run makes a message not eligible', async () => {
    const run = await chatWithRun('default', 'compaction');
    const id = await message(run, 'bypass');

    expect(await readsOf(run)).toEqual(nothing);
    expect(await hasEligible(run, id)).toBe(false);
  });

  it('names one message: an eligible older one does not make it eligible', async () => {
    const run = await chatWithRun('bypass');
    const older = await message(run, 'bypass');
    const later = await message(run, 'default');

    expect(await hasEligible(run, older)).toBe(true);
    expect(await hasEligible(run, later)).toBe(false);
    expect(await hasEligible(run)).toBe(true);
  });

  it('a withdrawal of the message that held another makes that one eligible', async () => {
    const run = await chatWithRun('bypass');
    const older = await message(run, 'default');
    const later = await message(run, 'bypass');

    expect(await hasEligible(run, later)).toBe(false);
    expect(await hasEligible(run)).toBe(false);

    await update(run, older, { state: 'withdrawn' });

    expect(await hasEligible(run)).toBe(true);
    expect(await hasEligible(run, older)).toBe(false);
    expect(await hasEligible(run, later, await createOwner())).toBe(false);
  });

  it('A message that is not eligible holds back a later one', async () => {
    const run = await chatWithRun('bypass');
    await message(run, 'default');
    await message(run, 'bypass');

    expect(await readsOf(run)).toEqual(nothing);
  });

  it('takes the oldest eligible messages up to the first that is not', async () => {
    const run = await chatWithRun('bypass');
    const first = await message(run, 'bypass');
    const second = await message(run, 'bypass');
    await message(run, 'default');
    await message(run, 'bypass');

    expect(await readsOf(run)).toEqual(taken(first, second));
    expect(await takenAtStart(run)).toEqual([first, second]);
  });

  it.each(['delivered', 'withdrawn'] as const)(
    'a %s message holds back nothing',
    async (state) => {
      const run = await chatWithRun('bypass');
      await update(run, await message(run, 'default'), { state });
      const later = await message(run, 'bypass');

      expect(await readsOf(run)).toEqual(taken(later));
    },
  );

  it('a message of another Chat holds back nothing', async () => {
    const run = await chatWithRun('bypass');

    const other = await tenantDb.runAs(run.userId, (tx) =>
      new ChatsRepository(tx).create({
        ownerUserId: run.userId,
        title: 'Other',
      }),
    );

    await message({ chatId: other.id, userId: run.userId }, 'default');
    const own = await message(run, 'bypass');

    expect(await readsOf(run)).toEqual(taken(own));
  });

  it('a message without a stored source mode is not eligible', async () => {
    const run = await chatWithRun('read-only');
    const id = await message(run, 'bypass');
    await message(run, 'bypass');
    await client.begin(async (tx) => {
      await tx`SELECT set_config('app.current_user_id', ${run.userId}, true)`;
      await tx`UPDATE chat_deliveries SET settings = '{}' WHERE id = ${id}`;
    });

    expect(await readsOf(run)).toEqual(nothing);
  });

  it('takes the items of the owner and job notices past a message that is not eligible', async () => {
    const run = await chatWithRun('bypass');
    await message(run, 'default');

    const insert = (
      producer: 'owner' | 'job',
      mode: 'steer' | 'interrupt' | 'queue' | 'notice',
    ) => {
      const id = crypto.randomUUID();

      return tenantDb.runAs(run.userId, async (tx) => {
        await tx.insert(chatDeliveries).values({
          id,
          chatId: run.chatId,
          ownerUserId: run.userId,
          producer,
          senderRef: producer === 'job' ? crypto.randomUUID() : null,
          mode,
          parts: [],
          settings: { permissionMode: 'read-only' },
        });

        return id;
      });
    };

    await insert('owner', 'queue');
    expect(await readsOf(run)).toEqual(nothing);

    const notice = await insert('job', 'notice');
    const steer = await insert('owner', 'steer');
    const interrupt = await insert('owner', 'interrupt');

    expect(await readsOf(run)).toEqual(taken(notice, steer, interrupt));
    expect(await takenAtStart(run)).toEqual([]);
  });

  it('another owner reads no message and no Run', async () => {
    const run = await chatWithRun('default');
    await message(run, 'default');

    const other = await createOwner();

    expect(await readsOf(run, other)).toEqual({
      ...nothing,
      stepEnd: 'cancel',
    });
    expect(await takenAtStart(run, other)).toEqual([]);
    expect((await readsOf(run)).pending).toBe(true);
  });
});

describe('the messages of a segment that never dispatched', () => {
  /** A Run of a new owner on a received message, with one delivered message. */
  async function runWithMessage(origin: Run['origin']) {
    const userId = await createOwner();

    const run = await tenantDb.runAs(userId, async (tx) => {
      const chat = await new ChatsRepository(tx).create({
        ownerUserId: userId,
        title: 'Recipient',
      });

      const received = await new MessagesRepository(tx).create({
        chatId: chat.id,
        role: 'user',
        senderUserId: null,
        parts: [],
      });

      return new RunsRepository(tx).create({
        chatId: chat.id,
        messageId: received.id,
        userId,
        modelId: 'model',
        origin,
      });
    });

    return { run, id: await delivered(run) };
  }

  async function delivered(run: Run): Promise<string> {
    const id = await message(run, 'default');

    await tenantDb.runAs(run.userId, (tx) =>
      new ChatDeliveriesRepository(tx).markDelivered(id, run.userId, {
        messageId: run.messageId ?? '',
        runId: run.id,
      }),
    );

    return id;
  }

  const append = (
    run: Run,
    type: RunEventType,
    deliveryIds: Array<string> = [],
  ) =>
    tenantDb.runAs(run.userId, (tx) =>
      new RunEventsRepository(tx).append(run.id, type, { deliveryIds }),
    );

  /** The messages that started the Run, and those that a return releases. */
  const outcomeOf = (run: Run, as = run.userId) =>
    tenantDb.runAs(as, async (tx) => {
      const messages = new ChatMessageDeliveriesRepository(tx);

      const held = await messages.listDeliveredFor(
        run.chatId,
        run.userId,
        run.messageId ?? '',
      );

      await new ChatDeliveriesRepository(tx).returnUndispatchedItems(run);

      const pending = await new ChatDeliveriesRepository(tx).listPending(
        run.chatId,
        run.userId,
      );

      return {
        started: held
          .filter(({ started }) => started)
          .map(({ item }) => item.id),
        returned: pending.map(({ id }) => id),
      };
    });

  it('The message that started a Run stays with it', async () => {
    const { run, id } = await runWithMessage('agent');

    expect(await outcomeOf(run)).toEqual({ started: [id], returned: [] });
  });

  it('a message in the user message of an owner Run joined that Run', async () => {
    const { run, id } = await runWithMessage('owner');

    expect(await outcomeOf(run)).toEqual({ started: [], returned: [id] });
  });

  it('only the message that a delivery names joined an agent Run', async () => {
    const { run, id } = await runWithMessage('agent');
    const joined = await delivered(run);
    await append(run, 'run.delivered', [crypto.randomUUID(), joined]);
    // Another event type names an item without a delivery of it.
    await append(run, 'run.resumed', [id]);
    const later = await message(run, 'default');

    expect(await outcomeOf(run)).toEqual({
      started: [id],
      returned: [joined, later],
    });
  });

  it('a delivery of another Run does not make a message join', async () => {
    const { run, id } = await runWithMessage('agent');

    const other = await tenantDb.runAs(run.userId, async (tx) => {
      const chat = await new ChatsRepository(tx).create({
        ownerUserId: run.userId,
        title: 'Other',
      });

      return new RunsRepository(tx).create({
        chatId: chat.id,
        messageId: null,
        kind: 'compaction',
        userId: run.userId,
        modelId: 'model',
      });
    });

    await append(other, 'run.delivered', [id]);

    expect(await outcomeOf(run)).toEqual({ started: [id], returned: [] });
  });

  it('a dispatched segment returns nothing', async () => {
    const { run } = await runWithMessage('owner');
    await append(run, 'model.requested');

    expect(await outcomeOf(run)).toEqual({ started: [], returned: [] });
  });

  it('a segment after a dispatched one returns its message', async () => {
    const { run, id } = await runWithMessage('owner');
    await append(run, 'model.requested');
    await append(run, 'run.delivered', [id]);

    expect(await outcomeOf(run)).toEqual({ started: [], returned: [id] });
  });

  /** Move the unsent messages of the turn, and list what the new message holds. */
  const movedBy = (run: Run, as = run.userId) =>
    tenantDb.runAs(as, async (tx) => {
      const messages = new ChatMessageDeliveriesRepository(tx);
      const to = crypto.randomUUID();
      await messages.moveUnsent(run, run.messageId ?? '', to);

      return messages.listDeliveredFor(run.chatId, run.userId, to);
    });

  it('a turn that moves carries its unsent messages, also of an earlier Run', async () => {
    const { run, id } = await runWithMessage('agent');
    const joined = await delivered(run);
    await append(run, 'run.delivered', [joined]);
    await message(run, 'default');
    // A follow-up Run of the turn moves it.
    const followUp = { ...run, id: crypto.randomUUID() };

    expect(await movedBy(followUp, await createOwner())).toEqual([]);
    expect(await movedBy(followUp)).toMatchObject([
      { item: { id, runId: run.id }, started: true },
      { item: { id: joined, runId: run.id }, started: false },
    ]);
  });

  it('a turn whose message holds the stored item carries nothing', async () => {
    const { run, id } = await runWithMessage('agent');
    await tenantDb.runAs(run.userId, (tx) =>
      tx
        .update(storedMessages)
        .set({
          parts: [
            createChatMessageItem({
              runId: run.id,
              message: {
                kind: 'written',
                writeBack: false,
                senderChatId: crypto.randomUUID(),
                sourceRunId: crypto.randomUUID(),
                title: null,
                body: 'default',
              },
              started: true,
              artifactLocator: undefined,
              writeOffered: true,
              subagent: false,
            }),
          ],
        })
        .where(eq(storedMessages.id, run.messageId ?? '')),
    );

    expect(await movedBy(run)).toEqual([]);
    expect((await outcomeOf(run)).started).toEqual([id]);
  });

  it('another owner returns no message', async () => {
    const { run, id } = await runWithMessage('owner');

    expect(await outcomeOf(run, await createOwner())).toEqual({
      started: [],
      returned: [],
    });
    expect(await outcomeOf(run)).toEqual({ started: [], returned: [id] });
  });
});
