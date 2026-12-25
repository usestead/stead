import { drizzle } from 'drizzle-orm/postgres-js';

import { type Run } from '../../db/schema';
import { asDouble } from '../../testing/support';
import * as queuePromotion from '../queue-promotion';
import { type RunJob } from '../run-queues';
import * as replyFinalizer from '../run-reply-finalizer';
import { type TerminalRunStatus } from '../run-status';
import { RunEventsRepository, RunsRepository } from '../runs-repository';
import { RunSettlement } from './run-settlement.service';

type Dependencies = ConstructorParameters<typeof RunSettlement>;

const RUN_ID = '11111111-1111-4111-8111-111111111111';
const CHAT_ID = '22222222-2222-4222-8222-222222222222';

/** Settle one Run in a transaction, with what the settlement found around it. */
async function settle(
  input: {
    status?: TerminalRunStatus;
    kind?: Run['kind'];
    cancelRequestedAt?: Date;
    promoted?: RunJob;
  } = {},
) {
  const status = input.status ?? 'completed';
  const tx = drizzle.mock();

  vi.spyOn(RunsRepository.prototype, 'markFinished').mockResolvedValue(
    asDouble<Run>({
      id: RUN_ID,
      chatId: CHAT_ID,
      userId: 'owner-1',
      kind: input.kind ?? 'turn',
      status,
      cancelRequestedAt: input.cancelRequestedAt ?? null,
    }),
  );
  vi.spyOn(RunEventsRepository.prototype, 'append').mockResolvedValue(
    asDouble({}),
  );
  vi.spyOn(replyFinalizer, 'finalizeRunReply').mockResolvedValue(undefined);

  const promote = vi
    .spyOn(queuePromotion, 'promoteNextQueueItem')
    .mockResolvedValue(input.promoted);

  const recheck = vi.fn(() => Promise.resolve());
  const startAfterCompletion = vi.fn(() => Promise.resolve());

  const settlement = new RunSettlement(
    asDouble<Dependencies[0]>({}),
    asDouble<Dependencies[1]>({
      config: { models: [], tools: { permissionModes: ['default'] } },
    }),
    asDouble<Dependencies[2]>({}),
    asDouble<Dependencies[3]>({}),
    { dispatch: vi.fn() },
    { boundaryItems: vi.fn(), recheckOrdinarySettlement: recheck },
    { startAfterCompletion },
  );

  await settlement.finishRunInTransaction(tx, {
    userId: 'owner-1',
    runId: RUN_ID,
    status,
  });

  return { tx, promote, recheck, startAfterCompletion };
}

describe('RunSettlement and a pending Chat-to-Chat message', () => {
  afterEach(() => vi.restoreAllMocks());

  it('starts the message after a completed Run, in its transaction', async () => {
    const { tx, promote, recheck, startAfterCompletion } = await settle();

    expect(startAfterCompletion).toHaveBeenCalledExactlyOnceWith(tx, {
      chatId: CHAT_ID,
      ownerUserId: 'owner-1',
    });
    // An owner queue item and a job notice each go first.
    expect(promote).toHaveBeenCalledBefore(startAfterCompletion);
    expect(recheck).toHaveBeenCalledBefore(startAfterCompletion);
  });

  it.each<[string, Parameters<typeof settle>[0]]>([
    ['the Run failed', { status: 'failed' }],
    ['the Run was cancelled', { status: 'cancelled' }],
    ['the Run expired', { status: 'expired' }],
    ['the owner asked to stop the Run', { cancelRequestedAt: new Date(0) }],
    [
      'an owner queue item starts',
      { promoted: asDouble<RunJob>({ runId: 'promoted' }) },
    ],
    ['a compaction Run ends', { kind: 'compaction' }],
  ])('starts no message when %s', async (_case, input) => {
    expect((await settle(input)).startAfterCompletion).not.toHaveBeenCalled();
  });
});
