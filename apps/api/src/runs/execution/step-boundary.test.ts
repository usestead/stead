import { drizzle } from 'drizzle-orm/postgres-js';

import { ChatDeliveriesRepository } from '../../chats/chat-deliveries.repository';
import { type Db, type TenantRunner } from '../../db/tenant-db.service';
import { asDouble } from '../../testing/support';
import { RunEventsRepository } from '../runs-repository';
import { AttemptState, type FailedSend } from './attempt-state';
import { StepBoundary, type StepBoundaryDeps } from './step-boundary';

function fixture() {
  const tx: Db = drizzle.mock();
  const state = new AttemptState(undefined, [], false);
  const hasEligible = vi.fn(() => Promise.resolve(true));
  const tenantDb: TenantRunner = { runAs: (_owner, work) => work(tx) };

  const ordinary = vi
    .spyOn(ChatDeliveriesRepository.prototype, 'stepEndSignal')
    .mockResolvedValue(undefined);

  vi.spyOn(RunEventsRepository.prototype, 'listByRunId').mockResolvedValue([]);

  const boundary = new StepBoundary(
    asDouble<StepBoundaryDeps>({
      state,
      tenantDb,
      input: { runId: 'run', userId: 'owner', chatId: 'chat' },
      attempt: { attemptId: 'attempt', permissionMode: 'read-only' },
      execution: { prepared: { toolDeclarations: [] } },
      requestUsageReceipts: [],
      progress: { recordQuotaRecovery: () => Promise.resolve() },
      compactionTrigger: {
        automaticCompactionDueAtBoundary: () => Promise.resolve(false),
      },
      monitorRuns: { hasEligible },
    }),
  );

  return { boundary, ordinary, hasEligible, state, tx };
}

afterEach(() => vi.restoreAllMocks());

it.each([true, false])(
  'uses an ordinary idle step boundary only when progress is eligible: %s',
  async (eligible) => {
    const { boundary, ordinary, hasEligible, state, tx } = fixture();

    hasEligible.mockResolvedValue(eligible);
    await expect(boundary.stopWhenExtra()).resolves.toBe(eligible);
    expect(state.stopCause).toBe(eligible ? 'delivery' : undefined);
    expect(ordinary).toHaveBeenCalledWith({
      runId: 'run',
      chatId: 'chat',
      userId: 'owner',
      kind: 'turn',
      permissionMode: 'read-only',
    });
    expect(hasEligible).toHaveBeenCalledWith(tx, {
      chatId: 'chat',
      ownerUserId: 'owner',
    });
  },
);

it('does not interrupt the wait step or override an ordinary cancellation', async () => {
  const { boundary, ordinary, hasEligible, state } = fixture();

  state.markWaitPending();
  await expect(boundary.stopWhenExtra()).resolves.toBe(false);
  expect(state.stopCause).toBeUndefined();
  ordinary.mockResolvedValueOnce('cancel');
  await expect(boundary.stopWhenExtra()).resolves.toBe(true);
  expect(state.stopCause).toBe('cancel');
  expect(hasEligible).not.toHaveBeenCalled();
});

it('does not open a monitor delivery boundary after the model send failed', async () => {
  const { boundary, hasEligible, state } = fixture();

  state.recordSendFailure(asDouble<FailedSend>({ step: 0 }));
  await expect(boundary.stopWhenExtra()).resolves.toBe(true);
  await expect(boundary.resolveFailedStepBoundary()).resolves.toBeUndefined();
  expect(hasEligible).not.toHaveBeenCalled();
});
