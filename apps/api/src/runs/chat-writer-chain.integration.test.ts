/**
 * The write chain charge of a `write` to another Chat (chat-messaging), through
 * the writer of the worker against Postgres: the charge commits with the
 * message, and the limit refuses with neither.
 *
 * Needs TEST_DATABASE_URL; run by `test:integration`.
 */

import { eq, sql } from 'drizzle-orm';

import { ChatsRepository } from '../chats/chats-repository';
import { chatDeliveries, chats, writeChains, type Run } from '../db/schema';
import { InstanceConfigService } from '../instance-config/instance-config.service';
import { useChatMessageRunsFixture } from '../testing/chat-message-runs.test-fixture';
import { waitFor } from '../testing/support';
import { type ToolContext, type ToolResult } from '../tools/types';
import { deliverPendingSteering } from './control/segment-delivery';

if (!process.env['TEST_DATABASE_URL']) {
  throw new Error(
    'chat-writer-chain.integration.test.ts requires TEST_DATABASE_URL; run it with `pnpm --filter api test:integration`.',
  );
}

vi.setConfig({ testTimeout: 90_000 });

describe('the write chain of a write to another Chat', () => {
  const t = useChatMessageRunsFixture('chat-writer-chain');

  const setLimit = (limit: number | null) => {
    t.service(InstanceConfigService).config.runs.maxWritesPerChain = limit;
  };

  afterEach(() => {
    vi.restoreAllMocks();
    setLimit(100);
  });

  /** A Chat in which a message can start a Run. */
  const idleChat = async () =>
    (await t.settle(await t.sourceRun(), 'completed')).chatId;

  const writeTo = async (run: Run, chatId: string) =>
    t.callWrite(await t.claim(run), `chat://${chatId}`);

  /** The Run that a write of `run` starts in a Chat of its own. */
  async function startedBy(run: Run): Promise<Run> {
    const chatId = await idleChat();
    expect(await writeTo(run, chatId)).toMatchObject({ delivery: 'started' });

    return t.latestRun(chatId);
  }

  /**
   * Two claimed Runs of one write chain with this count. They start through the
   * admission, which charges nothing.
   */
  async function sharedChain(count: number) {
    const source = await t.sourceRun();
    await t.setChainCount(source.writeChainId, count);
    const contexts: Array<ToolContext> = [];

    for (const chatId of [await idleChat(), await idleChat()]) {
      const { startedRunId = '' } = await t.write(source, chatId);
      const run = await t.requireRun(startedRunId);
      expect(run.writeChainId).toBe(source.writeChainId);
      contexts.push(await t.claim(run));
    }

    return { chainId: source.writeChainId, contexts };
  }

  const nativeEvents = async (run: Run) =>
    (await t.fx.types(run.id)).filter((type) => type.startsWith('native.'));

  /** Wait until `count` transactions wait for a lock with such a statement. */
  const lockWaiters = (statement: string, count: number) =>
    waitFor(
      async () => {
        const waiting = await t.fx.harness.db.execute(sql`
          SELECT 1 FROM pg_stat_activity
          WHERE wait_event_type = 'Lock' AND datname = current_database()
            AND query LIKE ${statement}`);

        return waiting.length === count ? true : undefined;
      },
      10_000,
      `${count} transactions to wait`,
    );

  it('A refused write is not counted', async () => {
    const run = await t.sourceRun();
    await t.setChainCount(run.writeChainId, 5);
    const chatId = await idleChat();
    await t.fx.db((tx) =>
      new ChatsRepository(tx).update(chatId, t.fx.userId, { archived: true }),
    );

    expect(await writeTo(run, chatId)).toMatchObject({ type: 'conflict' });
    expect(await t.chainCount(run.writeChainId)).toBe(5);
  });

  it.each([
    ['The write after the limit is refused', 100, 100],
    ['A lower limit applies to a write chain that is over it', 10, 40],
  ])('%s', async (_scenario, limit, count) => {
    setLimit(limit);
    const run = await t.sourceRun();
    await t.setChainCount(run.writeChainId, count);
    const chatId = await idleChat();
    const before = await t.fx.messages(chatId);

    expect(await writeTo(run, chatId)).toEqual({
      status: 'error',
      type: 'rate_limited',
      message: `The limit of ${limit} Chat-to-Chat messages for this chain of work is reached. Do not try this write again. Finish your reply and state where the work stands.`,
    });

    expect(await t.chainCount(run.writeChainId)).toBe(count);
    expect(await t.runsOf(chatId)).toHaveLength(1);
    expect(await t.pendingIds(chatId)).toEqual([]);
    expect(await t.fx.messages(chatId)).toEqual(before);
    // The Run continues: nothing marks it, and a recovery finds no attempt.
    expect((await t.requireRun(run.id)).status).toBe('running_model');
    expect(await nativeEvents(run)).toEqual([]);
  });

  it('refuses a message that would only wait, also at the limit', async () => {
    const run = await t.sourceRun();
    await t.setChainCount(run.writeChainId, 100);
    const live = await t.sourceRun();

    expect(await writeTo(run, live.chatId)).toMatchObject({
      type: 'rate_limited',
    });
    expect(await t.pendingIds(live.chatId)).toEqual([]);
  });

  it('The operator disables the limit', async () => {
    setLimit(null);
    const run = await t.sourceRun();
    await t.setChainCount(run.writeChainId, 500);

    expect(await writeTo(run, await idleChat())).toMatchObject({
      status: 'success',
    });
    expect(await t.chainCount(run.writeChainId)).toBe(501);
  });

  it('A failed enqueue leaves no trace', async () => {
    const run = await t.sourceRun();
    const chatId = await idleChat();
    const before = await t.fx.messages(chatId);
    vi.spyOn(
      t.fx.harness.dispatch,
      'enqueueInTransaction',
    ).mockRejectedValueOnce(new Error('injected queue failure'));

    expect(await writeTo(run, chatId)).toEqual({
      status: 'error',
      type: 'execution_failed',
      message:
        'The message was not sent, and nothing changed in that Chat. It is safe to try this write again.',
    });

    expect(await t.pendingIds(chatId)).toEqual([]);
    expect(await t.fx.messages(chatId)).toEqual(before);
    expect(await t.runsOf(chatId)).toHaveLength(1);
    expect(await t.chainCount(run.writeChainId)).toBe(0);
    expect(await nativeEvents(run)).toEqual([]);
    expect((await t.requireRun(run.id)).status).toBe('running_model');
  });

  it('Two writes race for the last place', async () => {
    const { chainId, contexts } = await sharedChain(99);
    // Two recipients: the lock of one Chat would put the writes in order.
    const recipients = [await idleChat(), await idleChat()];
    let results: Promise<Array<ToolResult>> | undefined;

    await t.fx.db(async (tx) => {
      await tx.select().from(writeChains).for('update');
      results = Promise.all(
        contexts.map((context, index) =>
          t.callWrite(context, `chat://${recipients[index]}`),
        ),
      );
      // Both writes reach the charge before either one counts.
      await lockWaiters('insert into "write_chains"%', 2);
    });

    const statuses = (await results)?.map(({ status }) => status);
    expect(new Set(statuses)).toEqual(new Set(['success', 'error']));
    expect(await t.chainCount(chainId)).toBe(100);

    // One owner Run in each recipient, and one Run that the sent message started.
    const runs = await Promise.all(recipients.map((id) => t.runsOf(id)));
    expect(runs.flat()).toHaveLength(3);
  });

  it('Two writes at once to one idle Chat start one Run', async () => {
    const { chainId, contexts } = await sharedChain(0);
    const chatId = await idleChat();
    let results: Promise<Array<ToolResult>> | undefined;

    await t.fx.db(async (tx) => {
      await tx.select().from(chats).where(eq(chats.id, chatId)).for('update');
      results = Promise.all(
        contexts.map((context) => t.callWrite(context, `chat://${chatId}`)),
      );
      await lockWaiters('select %from "chats"%for update%', 2);
    });

    // The second message joins the Run that the first one started.
    const deliveries = (await results)?.map((result) =>
      result.status === 'success' ? result.delivery : result.type,
    );

    expect(new Set(deliveries)).toEqual(new Set(['started', 'steered']));

    const runs = await t.runsOf(chatId);
    expect(runs).toHaveLength(2);
    expect((await t.latestRun(chatId)).origin).toBe('agent');

    const items = await t.fx.db((tx) =>
      tx.select().from(chatDeliveries).where(eq(chatDeliveries.chatId, chatId)),
    );

    expect(new Set(items.map(({ state }) => state))).toEqual(
      new Set(['delivered', 'pending']),
    );
    expect(items).toHaveLength(2);
    expect(await t.chainCount(chainId)).toBe(2);
  });

  it('Two opposite writes at the same time both succeed', async () => {
    const [a, b] = [await t.sourceRun(), await t.sourceRun()];
    const [fromA, fromB] = [await t.claim(a), await t.claim(b)];
    let results: Promise<Array<ToolResult>> | undefined;

    await t.fx.db(async (tx) => {
      await tx.select().from(chats).for('update');
      results = Promise.all([
        t.callWrite(fromA, `chat://${b.chatId}`),
        t.callWrite(fromB, `chat://${a.chatId}`),
      ]);
      // Each write holds its own Run and waits for the Chat of the other.
      await lockWaiters('select %from "chats"%for update%', 2);
    });

    expect(await results).toMatchObject([
      { status: 'success', delivery: 'steered' },
      { status: 'success', delivery: 'steered' },
    ]);
    expect([
      await t.chainCount(a.writeChainId),
      await t.chainCount(b.writeChainId),
    ]).toEqual([1, 1]);
  });

  it('The owner deletes one Chat of a write chain', async () => {
    const a = await t.sourceRun();
    await t.setChainCount(a.writeChainId, 59);
    const b = await startedBy(a);
    await t.settle(a, 'completed');
    expect(await t.chainCount(b.writeChainId)).toBe(60);

    await t.chatsService().deleteChat(t.fx.userId, a.chatId);

    await startedBy(b);
    expect(await t.chainCount(b.writeChainId)).toBe(61);
  });

  it('The owner steers a Run at a count of 40', async () => {
    const run = await t.sourceRun();
    await t.setChainCount(run.writeChainId, 40);
    const { attemptId = '' } = await t.claim(run);
    await t.fx.storeItems(run.chatId, ['do this'], 'steer');
    await t.fx.db((tx) =>
      deliverPendingSteering(tx, {
        run: { runId: run.id, userId: run.userId },
        attemptId,
        models: [],
        deadWorkerAfterSeconds: 60,
      }),
    );

    await startedBy(run);

    const { writeChainId } = await t.requireRun(run.id);
    expect(writeChainId).not.toBe(run.writeChainId);
    expect(await t.chainCount(writeChainId)).toBe(1);
    expect(await t.chainCount(run.writeChainId)).toBe(40);
  });

  it('Two Chats share one write chain', async () => {
    const a = await t.sourceRun();
    const b = await startedBy(a);
    await t.settle(a, 'completed');

    expect(await writeTo(b, a.chatId)).toMatchObject({ delivery: 'started' });

    const back = await t.latestRun(a.chatId);
    expect([b.writeChainId, back.writeChainId]).toEqual([
      a.writeChainId,
      a.writeChainId,
    ]);
    expect(await t.chainCount(a.writeChainId)).toBe(2);
  });

  it('Two jobs of a Run that sent nothing share its write chain', async () => {
    setLimit(1);
    const run = await t.sourceRun();
    const jobs = [await t.startJob(run), await t.startJob(run)];
    await t.settle(run, 'completed');
    const results: Array<ToolResult> = [];

    for (const job of jobs) {
      await t.settleJob(job);
      const notice = await t.latestRun(run.chatId);
      expect(notice.id).not.toBe(run.id);
      results.push(await writeTo(notice, await idleChat()));
      await t.settle(notice, 'completed');
    }

    // The message of the first Run takes the one place of the second.
    expect(results).toMatchObject([
      { status: 'success' },
      { type: 'rate_limited' },
    ]);
    expect(await t.chainCount(run.writeChainId)).toBe(1);
  });

  it('A Continue starts a new write chain', async () => {
    const source = await t.sourceRun();
    await t.setChainCount(source.writeChainId, 99);
    const started = await startedBy(source);
    await t.storePartialReply(started);
    await t.settle(started, 'failed');

    const continued = await t.followUp(started, 'continue');
    await startedBy(continued);

    expect(await t.chainCount(source.writeChainId)).toBe(100);
    expect(await t.chainCount(continued.writeChainId)).toBe(1);
  });
});
