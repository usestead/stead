import { randomUUID } from 'node:crypto';

import { ChatsRepository, MessagesRepository } from '../chats/chats-repository';
import { ChatDeliveriesRepository } from '../chats/chat-deliveries.repository';
import { createMonitorNoticeItem } from '../chats/monitor-context-item';
import { bashMonitors, chatDeliveries } from '../db/schema';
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
import { BashMonitorRunService } from './bash-monitor-run.service';
import { RunEventsRepository, RunsRepository } from './runs-repository';

if (!process.env.TEST_DATABASE_URL) {
  throw new Error(
    'Bash monitor restart tests require the integration database',
  );
}

vi.setConfig({ testTimeout: 150_000 });

const modelId = 'monitor-restart-model';
const machine = 'monitor-restart-host';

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
      selector: modelId,
      revision: 1,
      effort: null,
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
        settings: { selector: modelId, permissionMode: 'default' },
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

async function putSettlementBehindQueuedRun(
  harness: WorkerHarness,
  saved: Pending,
) {
  const { scope, job, runId } = saved;

  return harness.tenantDb.runAs(scope.ownerUserId, async (tx) => {
    const settled = await new ChatJobsRepository(tx).settle(
      scope.chatId,
      scope.ownerUserId,
      job.id,
      { state: 'succeeded', result: { exitCode: 0 } },
    );

    if (!settled) throw new Error('fixture job did not settle');

    await new ChatDeliveriesRepository(tx).insertJobNotice(settled);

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

    return { settled, prior };
  });
}

it.each([false, true])(
  'recovers the stored batch across worker restart (rollback: %s)',
  async (rollback) => {
    const queueSchema = `${process.env.STEAD_TEST_SCHEMA_PREFIX ?? 'stead_t'}_mon_restart_${randomUUID().replaceAll('-', '').slice(0, 10)}`;
    const options = { queueSchema, localMachine: machine };

    const before = await bootWorkerHarness({
      ...options,
      allowedTools: ['monitor', 'read'],
      runsConcurrency: null,
      beforeInit: (models) => {
        models.register(modelId, { kind: 'complete', text: 'Observed.' });
      },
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
        await before.moduleRef.get(BashMonitorRunService).handle({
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
        beforeInit: (models) => {
          models.register(modelId, { kind: 'complete', text: 'Observed.' });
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
            current.every((run) => run.status === 'completed')
            ? current
            : undefined;
        },
        40_000,
        'the restarted worker to finish the queued notice',
      );

      await worker.moduleRef.get(BashMonitorRunService).handle({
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
          messages: await new MessagesRepository(tx).findByChatId(
            scope.chatId,
            scope.ownerUserId,
          ),
        }),
      );

      expect(result.runs).toHaveLength(rollback ? 2 : 1);
      expect(worker.models.prompts).toHaveLength(1);

      if (history !== undefined) {
        const { settled, prior } = history;
        expect(result.batch).toMatchObject({ state: 'withdrawn', parts: [] });
        expect(
          result.messages.find(({ id }) => id === prior.id)?.parts,
        ).toEqual(prior.parts);
        await expect(
          worker.tenantDb.runAs(scope.ownerUserId, (tx) =>
            new ChatJobsRepository(tx).findById(
              scope.chatId,
              scope.ownerUserId,
              settled.id,
            ),
          ),
        ).resolves.toEqual(settled);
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
