/**
 * The write chain of each Run (chat-messaging) against Postgres: an action of
 * the owner starts a new chain, and a job-notice Run joins the chain of the
 * Run that started its job. A test stores the count it needs; the charge of a
 * write is in `chat-writer-chain.integration.test.ts`.
 *
 * Needs TEST_DATABASE_URL; run by `test:integration`.
 */

import { randomUUID } from 'node:crypto';

import { type Run } from '../db/schema';
import { useChatMessageRunsFixture } from '../testing/chat-message-runs.test-fixture';
import { deliverPendingSteering } from './control/segment-delivery';
import { RunsRepository } from './runs-repository';
import { createUser } from '../testing/worker-harness';
import { WriteChainsRepository } from './write-chains-repository';

if (!process.env['TEST_DATABASE_URL']) {
  throw new Error(
    'write-chain-membership.integration.test.ts requires TEST_DATABASE_URL; run it with `pnpm --filter api test:integration`.',
  );
}

vi.setConfig({ testTimeout: 90_000 });

describe('write chain membership', () => {
  const t = useChatMessageRunsFixture('write-chain');

  const sentRun = async () => t.send((await t.createChat()).id);

  it('A new Run has a count of zero', async () => {
    const run = await sentRun();

    expect(await t.chainCount(run.writeChainId)).toBe(0);
  });

  it('A Continue starts a new write chain', async () => {
    const run = await sentRun();
    await t.setChainCount(run.writeChainId, 100);
    await t.storePartialReply(run);
    await t.settle(run, 'failed');

    const continued = await t.followUp(run, 'continue');

    expect(continued.followUpAction).toBe('continue');
    expect(await t.chainCount(run.writeChainId)).toBe(100);
    expect(await t.chainCount(continued.writeChainId)).toBe(0);
  });

  it('a send, a Regenerate, a queue item, and /compact each start a new write chain', async () => {
    const first = await sentRun();
    await t.settle(first, 'completed');
    const second = await t.send(first.chatId);
    await t.settle(second, 'completed');
    const regenerated = await t.followUp(second, 'regenerate');
    await t.send(first.chatId, { delivery: 'queue' });
    await t.settle(regenerated, 'completed');
    const promoted = await t.latestRun(first.chatId);
    await t.settle(promoted, 'completed');

    const compaction = await t.compact(first.chatId);
    const started = [first, second, regenerated, promoted, compaction];

    expect(started.map(({ kind }) => kind)).toEqual([
      'turn',
      'turn',
      'turn',
      'turn',
      'compaction',
    ]);
    expect(new Set(started.map(({ id }) => id)).size).toBe(5);
    expect(new Set(started.map(({ writeChainId }) => writeChainId)).size).toBe(
      5,
    );
  });

  it('Two Chats share one write chain', async () => {
    const first = await sentRun();
    const second = await t.settle(await sentRun(), 'completed');

    const { startedRunId = '' } = await t.write(first, second.chatId);
    const started = await t.requireRun(startedRunId);
    await t.settle(first, 'completed');
    const back = await t.write(started, first.chatId);
    const answered = await t.requireRun(back.startedRunId ?? '');

    expect(started.chatId).toBe(second.chatId);
    expect(answered.chatId).toBe(first.chatId);
    expect([started.writeChainId, answered.writeChainId]).toEqual([
      first.writeChainId,
      first.writeChainId,
    ]);
    expect(second.writeChainId).not.toBe(first.writeChainId);
  });

  it('Another owner reads and moves no write chain of a Run', async () => {
    const run = await sentRun();
    const job = await t.startJob(run);
    const { harness, userId } = t.fx;
    const other = await createUser(harness.db, 'chain-other');

    const chains = <T>(
      identity: string,
      work: (repository: WriteChainsRepository) => Promise<T>,
    ) =>
      harness.tenantDb.runAs(identity, (tx) =>
        work(new WriteChainsRepository(tx)),
      );

    // Another identity, and a forged owner under each identity.
    for (const [identity, owner] of [
      [other, userId],
      [other, other],
      [userId, other],
    ] as const) {
      expect(
        await chains(identity, (repository) =>
          repository.findByJob(job.id, owner),
        ),
      ).toBeUndefined();
      await chains(identity, (repository) =>
        repository.startNewChain(run.id, owner),
      );
      expect((await t.requireRun(run.id)).writeChainId).toBe(run.writeChainId);
    }

    // The owner reaches both, so only the owner check refused.
    expect(
      await chains(userId, (repository) =>
        repository.findByJob(job.id, userId),
      ),
    ).toBe(run.writeChainId);
    await chains(userId, (repository) =>
      repository.startNewChain(run.id, userId),
    );
    expect((await t.requireRun(run.id)).writeChainId).not.toBe(
      run.writeChainId,
    );
  });

  /** One step boundary of a live Run, as its worker delivers it. */
  async function boundary(run: Run): Promise<Run> {
    const attemptId = randomUUID();

    const delivery = await t.fx.db(async (tx) => {
      await new RunsRepository(tx).markStarted(run.id, run.userId, {
        attemptId,
      });

      return deliverPendingSteering(tx, {
        run: { runId: run.id, userId: run.userId },
        attemptId,
        models: [],
        deadWorkerAfterSeconds: 60,
      });
    });

    expect(delivery.kind).toBe('delivered');

    return t.requireRun(run.id);
  }

  it.each(['steer', 'interrupt'] as const)(
    'an owner %s that reaches a live Run moves it to a new write chain',
    async (mode) => {
      const run = await sentRun();
      await t.setChainCount(run.writeChainId, 40);
      await t.fx.storeItems(run.chatId, ['do this'], mode);

      // The item alone changes nothing: it has not reached the Run.
      expect((await t.requireRun(run.id)).writeChainId).toBe(run.writeChainId);

      const moved = await boundary(run);

      expect(moved.writeChainId).not.toBe(run.writeChainId);
      expect(await t.chainCount(moved.writeChainId)).toBe(0);
    },
  );

  it('a job notice that reaches a live Run keeps its write chain', async () => {
    const run = await sentRun();
    await t.settleJob(await t.startJob(run), { state: 'lost' });

    expect((await boundary(run)).writeChainId).toBe(run.writeChainId);
  });

  it('A job-notice Run stays on the write chain', async () => {
    const run = await sentRun();
    await t.setChainCount(run.writeChainId, 10);
    const job = await t.startJob(run);
    await t.settle(run, 'completed');

    await t.settleJob(job);

    const notice = await t.latestRun(run.chatId);
    expect(notice.id).not.toBe(run.id);
    expect(notice.writeChainId).toBe(run.writeChainId);
  });

  it('Two jobs of a Run that sent nothing share its write chain', async () => {
    const run = await sentRun();
    const jobs = [await t.startJob(run), await t.startJob(run)];
    await t.settle(run, 'completed');

    const noticeRuns: Array<Run> = [];

    for (const job of jobs) {
      await t.settleJob(job);
      const notice = await t.latestRun(run.chatId);
      noticeRuns.push(await t.settle(notice, 'completed'));
    }

    expect(new Set([run, ...noticeRuns].map(({ id }) => id)).size).toBe(3);
    expect(noticeRuns.map(({ writeChainId }) => writeChainId)).toEqual([
      run.writeChainId,
      run.writeChainId,
    ]);
  });

  it('a job-notice Run with notices of two jobs joins the chain of the first', async () => {
    const first = await sentRun();
    const firstJob = await t.startJob(first);
    await t.settle(first, 'completed');
    const second = await t.send(first.chatId);
    const secondJob = await t.startJob(second);
    await t.settle(second, 'completed');

    // A lost job starts no Run, so its notice waits for the next one.
    await t.settleJob(firstJob, { state: 'lost' });
    expect((await t.latestRun(first.chatId)).id).toBe(second.id);
    await t.settleJob(secondJob);

    const notice = await t.latestRun(first.chatId);
    expect(notice.id).not.toBe(second.id);
    expect(notice.writeChainId).toBe(first.writeChainId);
    expect(notice.writeChainId).not.toBe(second.writeChainId);
    expect(await t.pendingIds(first.chatId)).toEqual([]);
  });
});
