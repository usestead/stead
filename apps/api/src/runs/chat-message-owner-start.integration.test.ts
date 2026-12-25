/**
 * The pending Chat-to-Chat messages that a user message of the owner takes when
 * it starts a Run (chat-messaging), on the production services against Postgres
 * and pg-boss. No worker runs, so each Run stays where the test puts it.
 *
 * Needs TEST_DATABASE_URL; run by `test:integration`.
 */

import { eq } from 'drizzle-orm';

import { ChatDeliveriesService } from '../chats/deliveries/chat-deliveries.service';
import { runs, type ChatDelivery, type Run } from '../db/schema';
import { type PermissionMode } from '../db/schema/permission-mode';
import { InstanceConfigService } from '../instance-config/instance-config.service';
import { useChatMessageRunsFixture } from '../testing/chat-message-runs.test-fixture';
import { RunWaitService } from './run-wait.service';

if (!process.env['TEST_DATABASE_URL']) {
  throw new Error(
    'chat-message-owner-start.integration.test.ts requires TEST_DATABASE_URL; run it with `pnpm --filter api test:integration`.',
  );
}

vi.setConfig({ testTimeout: 90_000 });

describe('a pending message when the owner starts a Run', () => {
  const t = useChatMessageRunsFixture('message-owner-start');

  afterEach(() => vi.restoreAllMocks());

  /** Chat B with a live Run and a pending message of a `default` Run. */
  async function heldMessage() {
    const source = await t.sourceRun('default');

    const live = await t.send((await t.createChat()).id, {
      permissionMode: 'bypass',
    });

    const { item } = await t.write(source, live.chatId);

    return { source, live, item, chatId: live.chatId };
  }

  const expectTaken = async (item: ChatDelivery, run: Run) =>
    expect(await t.fx.itemState(item.id)).toMatchObject({
      state: 'delivered',
      runId: run.id,
      deliveredMessageId: run.messageId,
    });

  it('The owner starts a Run later', async () => {
    const { source, live, item, chatId } = await heldMessage();
    await t.settle(live, 'cancelled');

    const run = await t.send(chatId);

    await expectTaken(item, run);
    expect(await t.pendingIds(chatId)).toEqual([]);
    // The Run keeps the origin and the write chain of the send.
    expect(run).toMatchObject({ origin: 'owner', permissionMode: 'default' });
    expect(run.writeChainId).not.toBe(source.writeChainId);
  });

  it.each<[PermissionMode, started: boolean]>([
    ['default', true],
    ['bypass', false],
  ])(
    'a promoted queue item in the mode %s takes the message: %s',
    async (permissionMode, takes) => {
      const { live, item, chatId } = await heldMessage();
      await t.send(chatId, { delivery: 'queue', permissionMode });

      await t.settle(live, 'completed');

      const promoted = await t.latestRun(chatId);
      expect(promoted.id).not.toBe(live.id);

      if (takes) await expectTaken(item, promoted);
      else expect(await t.pendingIds(chatId)).toEqual([item.id]);
    },
  );

  it('a paused item that the owner releases takes the message', async () => {
    const { live, item, chatId } = await heldMessage();
    await t.send(chatId, { delivery: 'queue' });
    await t.settle(live, 'cancelled');
    const [, ownerItem = ''] = await t.pendingIds(chatId);

    const { harness } = t.fx;

    await new ChatDeliveriesService(
      harness.tenantDb,
      harness.models,
      t.service(InstanceConfigService),
      harness.dispatch,
      t.service(RunWaitService),
      { withdraw: () => Promise.reject(new Error('unused')) },
    ).changeMode(chatId, ownerItem, 'steer', t.fx.userId);

    await expectTaken(item, await t.latestRun(chatId));
  });

  it('an owner /compact takes no message', async () => {
    const { live, item, chatId } = await heldMessage();
    await t.settle(live, 'cancelled');

    expect((await t.compact(chatId)).kind).toBe('compaction');

    expect(await t.pendingIds(chatId)).toEqual([item.id]);
  });

  it('a send returns the message of the stuck Run that it expires, and takes it', async () => {
    const { live, item, chatId } = await heldMessage();
    await t.settle(live, 'cancelled');
    // A Run whose job never reached the queue: the queue cannot execute it.
    vi.spyOn(t.fx.harness.dispatch, 'dispatch').mockResolvedValueOnce();
    const stuck = await t.send(chatId);
    await expectTaken(item, stuck);
    await t.fx.db((tx) =>
      tx
        .update(runs)
        .set({ createdAt: new Date(0) })
        .where(eq(runs.id, stuck.id)),
    );

    const next = await t.send(chatId);

    expect((await t.requireRun(stuck.id)).status).toBe('expired');
    await expectTaken(item, next);
  });

  it('a send whose enqueue fails returns the message at the end of its Run', async () => {
    const { live, item, chatId } = await heldMessage();
    await t.settle(live, 'cancelled');
    vi.spyOn(t.fx.harness.dispatch, 'dispatch').mockRejectedValueOnce(
      new Error('queue unavailable'),
    );

    await expect(t.send(chatId)).rejects.toThrow('queue unavailable');
    const run = await t.latestRun(chatId);
    await expectTaken(item, run);

    await t.settle(run, 'cancelled');

    expect(await t.pendingIds(chatId)).toEqual([item.id]);
  });
});
