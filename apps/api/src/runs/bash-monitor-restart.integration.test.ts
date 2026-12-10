import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';

import { toRunUserMessage } from '../chats/chat-message-parts';
import { ChatsRepository, MessagesRepository } from '../chats/chats-repository';
import { ChatDeliveriesRepository } from '../chats/chat-deliveries.repository';
import { createMonitorNoticeItem } from '../chats/monitor-context-item';
import { bashMonitors, chatDeliveries, runs } from '../db/schema';
import { RunsWorkerService } from './execution/runs-worker.service';
import { RUN_TIMEOUT_ABORT_REASON } from './execution/run-abort-classification';
import { RunExecutionService } from './run-execution.service';
import { BashMonitorObserver } from '../jobs/bash-monitor-observer.service';
import { ChatJobsRepository } from '../jobs/chat-jobs.repository';
import { newChatJob } from '../testing/chat-job-rows';
import { waitFor } from '../testing/support';
import {
  bootWorkerHarness,
  createUser,
  seedRun,
  type WorkerHarness,
} from '../testing/worker-harness';
import { BashMonitorService } from '../jobs/bash-monitor.service';
import { settleBashJob } from '../jobs/bash-registry/bash-job-store';
import {
  ModelNotAvailableError,
  resolveSelectionFromCatalog,
} from '../models/models.service';
import { JobNoticeRunService } from './job-notice-run.service';
import { RunWaitService } from './run-wait.service';
import { RunEventsRepository, RunsRepository } from './runs-repository';

if (!process.env.TEST_DATABASE_URL) {
  throw new Error(
    'Bash monitor restart tests require the integration database',
  );
}

vi.setConfig({ testTimeout: 150_000 });

const modelId = 'monitor-restart-model';
const machine = 'monitor-restart-host';
const settlementModel = 'monitor-restart-settlement';
const selector = '@monitor-restart';

function configureModels(models: WorkerHarness['models']) {
  models.register(modelId, { kind: 'complete', text: 'Observed.' });
  models.register(settlementModel, { kind: 'complete', text: 'Settled.' });

  vi.spyOn(models, 'resolveSelection').mockImplementation(
    (stored, request, writer, now) =>
      resolveSelectionFromCatalog(
        {
          defaultSelector: undefined,
          roleCandidates: () => [{ modelId }, { modelId: settlementModel }],
          model: (id) => models.validateModelSelection(id),
        },
        { stored, request, writer, now },
      ),
  );
}

async function persistPendingBatch(harness: WorkerHarness) {
  const ownerUserId = await createUser(harness.db, 'monitor-restart');

  const seeded = await seedRun({
    tenantDb: harness.tenantDb,
    userId: ownerUserId,
    modelId,
    text: 'Watch the job.',
  });

  const scope = { chatId: seeded.chatId, ownerUserId };

  return harness.tenantDb.runAs(ownerUserId, async (tx) => {
    await new ChatsRepository(tx).setModelSelection(scope.chatId, ownerUserId, {
      selector,
      revision: 1,
      effort: null,
      hold: {
        selector,
        modelId: settlementModel,
        effort: null,
        revertAt: new Date(0).toISOString(),
      },
    });
    const events = new RunEventsRepository(tx);

    await events.append(seeded.runId, 'run.created', {
      chatId: scope.chatId,
      messageId: seeded.userMessage.id,
    });
    await new RunsRepository(tx).markFinished(
      seeded.runId,
      ownerUserId,
      'completed',
    );

    const job = await new ChatJobsRepository(tx).insert(
      newChatJob({
        ...scope,
        runId: seeded.runId,
        seq: 1,
        settings: { selector: settlementModel, permissionMode: 'default' },
      }),
    );

    const batchId = randomUUID();
    const eligibleAt = new Date(Date.now() - 1000);

    const [row] = await tx
      .insert(bashMonitors)
      .values({
        ...scope,
        jobId: job.id,
        stdoutObserved: 7,
        state: 'active',
        expiresAt: new Date(Date.now() + 120_000),
        batchId,
        eligibleAt,
      })
      .returning();

    await tx.insert(chatDeliveries).values({
      ...scope,
      id: batchId,
      producer: 'monitor',
      mode: 'notice',
      senderRef: row.id,
      settings: null,
      parts: [],
    });

    return { scope, job, row, batchId, eligibleAt, runId: seeded.runId };
  });
}

type Pending = Awaited<ReturnType<typeof persistPendingBatch>>;

async function settleSource(harness: WorkerHarness, job: Pending['job']) {
  await settleBashJob(
    harness.tenantDb,
    job,
    {
      output: null,
      settlement: { state: 'succeeded', result: { exitCode: 0 } },
    },
    {
      maxBytes: 65_536,
      hostFiles: false,
      noticeRuns:
        harness.moduleRef.get<JobNoticeRunService>(JobNoticeRunService),
      wake: harness.moduleRef.get<RunWaitService>(RunWaitService),
    },
  );
}

async function putSettlementBehindQueuedRun(
  harness: WorkerHarness,
  saved: Pending,
) {
  const { scope, job, runId } = saved;
  await settleSource(harness, job);

  return harness.tenantDb.runAs(scope.ownerUserId, async (tx) => {
    const queued = await new RunsRepository(tx).findLatestByChatId(
      scope.chatId,
      scope.ownerUserId,
    );

    expect(queued).toMatchObject({ status: 'queued', modelId });

    const notice = await new ChatDeliveriesRepository(
      tx,
    ).lockFirstPendingJobNotice(scope.chatId, scope.ownerUserId);

    expect(notice).toMatchObject({
      settings: { selector: settlementModel },
    });

    const prior = await new MessagesRepository(tx).create({
      chatId: scope.chatId,
      role: 'user',
      senderUserId: null,
      parts: [
        createMonitorNoticeItem({
          runId,
          id: saved.row.id,
          locator: 'job://bash-1',
          streams: [
            {
              locator: 'job://bash-1/stdout',
              start: 0,
              end: 3,
              text: 'old',
              omitted: false,
              unavailable: false,
              truncated: false,
            },
          ],
        }),
      ],
    });

    return prior;
  });
}

it.each([
  'before',
  'after',
  'cancelled',
  'dispatched',
  'claim',
  'continuation',
  'continuation-dispatched',
] as const)(
  'handles ordinary settlement around monitor expiry (%s)',
  async (scenario) => {
    const harness = await bootWorkerHarness({
      localMachine: machine,
      allowedTools: ['monitor', 'read'],
      runsConcurrency: null,
      beforeInit: configureModels,
    });

    try {
      const { scope, job, row, eligibleAt } =
        await persistPendingBatch(harness);

      const { chatId, ownerUserId: userId } = scope;
      await harness.moduleRef.get(BashMonitorService).handle({
        ...scope,
        id: row.id,
        kind: 'deliver',
        due: eligibleAt.getTime(),
      });

      const queued = await harness.tenantDb.runAs(userId, async (tx) => {
        const repo = new RunsRepository(tx);
        const monitor = await repo.findActiveByChatId(chatId, userId);

        if (!monitor?.messageId) throw new Error('No queued monitor Run');

        const userMessage = await new MessagesRepository(tx).findById(
          chatId,
          userId,
          monitor.messageId,
        );

        if (!userMessage) throw new Error('No monitor trigger');

        if (scenario === 'cancelled')
          await repo.requestCancel(monitor.id, userId);

        if (scenario === 'dispatched' || scenario.startsWith('continuation'))
          await tx
            .update(runs)
            .set({ turnToolAvailability: [] })
            .where(eq(runs.id, monitor.id));

        if (scenario.startsWith('continuation')) {
          const events = new RunEventsRepository(tx);
          await events.append(monitor.id, 'model.requested', { modelId });
          await events.append(monitor.id, 'run.delivered', {
            messageId: monitor.messageId,
            monitorOnly: true,
          });

          if (scenario === 'continuation-dispatched')
            await events.append(monitor.id, 'model.requested', { modelId });
        }

        return {
          chatId,
          userId,
          runId: monitor.id,
          modelId,
          userMessage: toRunUserMessage(userMessage),
        };
      });

      const settlementFirst =
        scenario === 'before' ||
        scenario === 'claim' ||
        scenario.startsWith('continuation');

      if (settlementFirst) await settleSource(harness, job);

      if (scenario === 'claim') {
        await harness.moduleRef.get(RunExecutionService).claimRun({
          ...queued,
          expectedQueueIdentity: { currentJobId: null, wakeGeneration: 0 },
          abortSignal: AbortSignal.abort(RUN_TIMEOUT_ABORT_REASON),
        });
      } else {
        await harness.moduleRef
          .get(RunsWorkerService)
          ['expireDeadLetteredRun'](queued);
      }

      if (!settlementFirst) await settleSource(harness, job);

      const { expired, active } = await harness.tenantDb.runAs(
        userId,
        async (tx) => {
          const repo = new RunsRepository(tx);

          return {
            expired: await repo.findById(queued.runId, userId),
            active: await repo.findActiveByChatId(chatId, userId),
          };
        },
      );

      expect(expired?.status).toBe('expired');

      if (
        scenario === 'cancelled' ||
        scenario === 'dispatched' ||
        scenario === 'continuation-dispatched'
      ) {
        expect(active).toBeUndefined();
      } else {
        expect(active).toMatchObject({
          status: 'queued',
          modelId: settlementModel,
        });
      }
    } finally {
      await harness.close();
    }
  },
);

it('holds the Chat lock on a repeated archive until monitor retirement can finish', async () => {
  const harness = await bootWorkerHarness({ runsConcurrency: null });

  try {
    const { scope } = await persistPendingBatch(harness);
    const { chatId, ownerUserId } = scope;
    await harness.tenantDb.runAs(ownerUserId, (tx) =>
      new ChatsRepository(tx).update(chatId, ownerUserId, { archived: true }),
    );

    await harness.tenantDb.runAs(ownerUserId, async (tx) => {
      const archived = await new ChatsRepository(tx).update(
        chatId,
        ownerUserId,
        { archived: true },
      );

      expect(archived?.archivedAt).toBeInstanceOf(Date);
      // An unarchive needs this row lock before a new monitor can attach.
      await expect(
        harness.tenantDb.runAs(ownerUserId, (other) =>
          other.execute(
            sql`select id from chats where id = ${chatId} for update nowait`,
          ),
        ),
      ).rejects.toMatchObject({ cause: { code: '55P03' } });
    });
  } finally {
    await harness.close();
  }
});

it.each(['admitted', 'revoked', 'model-unavailable'] as const)(
  'recovers the stored batch or ordinary settlement across restart (%s)',
  async (scenario) => {
    const rollback = scenario !== 'admitted';
    const queueSchema = `${process.env.STEAD_TEST_SCHEMA_PREFIX ?? 'stead_t'}_mon_restart_${randomUUID().replaceAll('-', '').slice(0, 10)}`;
    const options = { queueSchema, localMachine: machine };

    const before = await bootWorkerHarness({
      ...options,
      allowedTools: ['monitor', 'read'],
      runsConcurrency: null,
      beforeInit: configureModels,
    });

    let after: WorkerHarness | undefined;
    let saved: Pending;

    let history:
      | Awaited<ReturnType<typeof putSettlementBehindQueuedRun>>
      | undefined;

    try {
      saved = await persistPendingBatch(before);
      const { scope, row, eligibleAt } = saved;
      await before.tenantDb.runAs(scope.ownerUserId, (tx) =>
        before.moduleRef
          .get(BashMonitorObserver)
          .schedule(tx, row, 'deliver', eligibleAt),
      );

      if (rollback) {
        await before.moduleRef.get(BashMonitorService).handle({
          ...scope,
          id: row.id,
          kind: 'deliver',
          due: eligibleAt.getTime(),
        });
        history = await putSettlementBehindQueuedRun(before, saved);
      }
    } finally {
      await before.close();
    }

    try {
      after = await bootWorkerHarness({
        ...options,
        allowedTools: rollback ? ['read'] : ['monitor', 'read'],
        toolPermissions: rollback ? { monitor: { reject: true } } : {},
        runsConcurrency: 1,
        beforeInit(models) {
          configureModels(models);

          if (scenario !== 'model-unavailable') return;

          vi.spyOn(models, 'createClient').mockImplementationOnce((id) => {
            expect(id).toBe(modelId);
            throw new ModelNotAvailableError(id);
          });
        },
      });
      const worker = after;
      const { scope, batchId, row, eligibleAt, runId } = saved;

      await waitFor(
        async () => {
          const current = await worker.tenantDb.runAs(scope.ownerUserId, (tx) =>
            new RunsRepository(tx).findByChatId(
              scope.chatId,
              scope.ownerUserId,
            ),
          );

          return current.length === (rollback ? 3 : 2) &&
            current.every(
              ({ id, modelId: served, status }) =>
                status ===
                (scenario === 'model-unavailable' &&
                id !== runId &&
                served === modelId
                  ? 'failed'
                  : 'completed'),
            )
            ? current
            : undefined;
        },
        40_000,
        'the restarted worker to finish the queued notice',
      );

      await worker.moduleRef.get(BashMonitorService).handle({
        ...scope,
        id: row.id,
        kind: 'deliver',
        due: eligibleAt.getTime(),
      });

      const result = await worker.tenantDb.runAs(
        scope.ownerUserId,
        async (tx) => ({
          batch: await new ChatDeliveriesRepository(tx).findById(
            batchId,
            scope.ownerUserId,
          ),
          runs: (
            await new RunsRepository(tx).findByChatId(
              scope.chatId,
              scope.ownerUserId,
            )
          ).filter((run) => run.id !== runId),
          selection: (
            await new ChatsRepository(tx).findById(
              scope.chatId,
              scope.ownerUserId,
            )
          )?.modelSelection,
          messages: await new MessagesRepository(tx).findByChatId(
            scope.chatId,
            scope.ownerUserId,
          ),
        }),
      );

      expect(result.runs).toHaveLength(rollback ? 2 : 1);
      expect(worker.models.prompts).toHaveLength(1);
      expect(result.selection).toMatchObject({ selector, effort: null });
      expect(result.selection).not.toHaveProperty('hold');

      if (history !== undefined) {
        const prior = history;
        expect(worker.models.streamCalls.map(({ modelId }) => modelId)).toEqual(
          [settlementModel],
        );
        expect(result.batch).toMatchObject({ state: 'withdrawn', parts: [] });
        expect(
          result.messages.find(({ id }) => id === prior.id)?.parts,
        ).toEqual(prior.parts);
        await expect(
          worker.tenantDb.runAs(scope.ownerUserId, (tx) =>
            new ChatJobsRepository(tx).findById(
              scope.chatId,
              scope.ownerUserId,
              saved.job.id,
            ),
          ),
        ).resolves.toMatchObject({
          state: 'succeeded',
          result: { exitCode: 0 },
        });
        expect(JSON.stringify(worker.models.prompts)).toContain(
          String.raw`producer=\"job\"`,
        );
      } else {
        expect(result.batch).toMatchObject({ state: 'delivered', parts: [] });
        expect(JSON.stringify(worker.models.prompts)).toContain(
          'job://bash-1/stdout captured bytes [0, 7)',
        );
      }
    } finally {
      await after?.close();
    }
  },
);
