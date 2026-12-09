import { InstanceConfigService } from '../instance-config/instance-config.service';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { MachineConnector } from '../machines/machine-connector.service';
import { BashMonitorObserver } from '../jobs/bash-monitor-observer.service';
import { BashMonitorService } from '../jobs/bash-monitor.service';
import { MONITOR_SOURCE } from './monitor-source';
import { settleBashJob } from '../jobs/bash-registry/bash-job-store';
import { JobNoticeRunService } from './job-notice-run.service';
import { RunsRepository } from './runs-repository';
import { bashMonitors, chatDeliveries, runs } from '../db/schema';
import { eq } from 'drizzle-orm';
import { newChatJob } from '../testing/chat-job-rows';
import { debitMonitorWake } from './job-notices/monitor-wake-allowance';
import { ChatsRepository, MessagesRepository } from '../chats/chats-repository';
import { BashMonitorStore } from '../jobs/bash-registry/bash-monitor-store';
import { observeBashJob } from '../jobs/bash-registry/bash-monitor-capture';
import { ChatDeliveriesService } from '../chats/deliveries/chat-deliveries.service';
import { ModelsService } from '../models/models.service';
import { RunWaitService } from './run-wait.service';
import { ChatJobsRepository } from '../jobs/chat-jobs.repository';
import {
  answer,
  call,
  useSegmentsFixture,
} from '../testing/run-segments.test-fixture';
import { waitFor } from '../testing/support';
import { RunEventsRepository } from './runs-repository';

if (!process.env.TEST_DATABASE_URL) {
  throw new Error('Bash monitor tests require the integration database');
}

vi.setConfig({ testTimeout: 90_000 });

describe('Bash monitor on a real Machine', () => {
  const fx = useSegmentsFixture('bash-monitor', {
    localMachine: 'bash-monitor-host',
    allowedTools: ['bash', 'monitor', 'read'],
    runsConcurrency: 2,
  });

  beforeAll(() => {
    const config = fx.harness.moduleRef.get<InstanceConfigService>(
      InstanceConfigService,
    );

    config.config.tools.permissionModes = ['default', 'read-only', 'bypass'];
  });

  async function seedSelected() {
    const ownerRun = await fx.seed();
    const noticeModel = `${ownerRun.modelId}-notices`;
    fx.harness.models.register(noticeModel, {
      kind: 'step-script',
      steps: [answer('Noted.')],
    });
    await fx.db((tx) =>
      new ChatsRepository(tx).setModelSelection(ownerRun.chatId, fx.userId, {
        selector: noticeModel,
        effort: null,
        revision: 1,
      }),
    );

    await fx.db((tx) =>
      new RunEventsRepository(tx).append(ownerRun.runId, 'run.created', {
        chatId: ownerRun.chatId,
        messageId: ownerRun.userMessage.id,
      }),
    );

    return { ...ownerRun, noticeModel };
  }

  async function seedProgress(
    chatId: string,
    runId: string,
    options: { future?: boolean; debit?: boolean; selector?: string } = {},
  ) {
    const ownerUserId = fx.userId;

    return fx.db(async (tx) => {
      const job = await new ChatJobsRepository(tx).insert(
        newChatJob({
          chatId,
          ownerUserId,
          seq: 1,
          runId,
          ...(options.selector !== undefined && {
            settings: { selector: options.selector, permissionMode: 'default' },
          }),
        }),
      );

      const batchId = crypto.randomUUID();
      const now = new Date();

      const [row] = await tx
        .insert(bashMonitors)
        .values({
          chatId,
          ownerUserId,
          jobId: job.id,
          state: 'active',
          expiresAt: new Date(now.getTime() + 120_000),
          stdoutObserved: 7,
          batchId,
          eligibleAt: new Date(
            now.getTime() + (options.future ? 60_000 : -1000),
          ),
        })
        .returning();

      await tx.insert(chatDeliveries).values({
        id: batchId,
        chatId,
        ownerUserId,
        producer: 'monitor',
        senderRef: row.id,
        mode: 'notice',
        settings: null,
        parts: [],
      });

      if (options.debit)
        await debitMonitorWake(tx, { chatId, ownerUserId }, now);

      return { row, job, batchId };
    });
  }

  async function settleSource(
    job: Awaited<ReturnType<typeof seedProgress>>['job'],
  ) {
    const { tenantDb, moduleRef } = fx.harness;

    await settleBashJob(
      tenantDb,
      job,
      {
        output: null,
        settlement: { state: 'succeeded', result: { exitCode: 0 } },
      },
      {
        maxBytes: 65_536,
        hostFiles: false,
        noticeRuns: moduleRef.get(JobNoticeRunService),
        wake: moduleRef.get(RunWaitService),
      },
    );
  }

  function mockExcerpt() {
    const observer =
      fx.harness.moduleRef.get<BashMonitorObserver>(BashMonitorObserver);

    return vi.spyOn(observer, 'readExcerpt').mockResolvedValue({
      text: 'sample!',
      reportedThrough: 7,
      unavailable: false,
      omitted: false,
    });
  }

  it('sends an early stderr excerpt from byte zero before ordinary settlement', async () => {
    const release = join(fx.directory, 'release');
    const ownerRun = await seedSelected();

    const connector =
      fx.harness.moduleRef.get<MachineConnector>(MachineConnector);

    const session = await connector.jobsClient('bash-monitor-host');

    let launches = 0;
    const scoped = { chatId: ownerRun.chatId, ownerUserId: fx.userId };

    const binding = vi.spyOn(connector, 'jobsClient').mockImplementation(() =>
      Promise.resolve({
        ...session,
        client: {
          ...session.client,
          createJob: async (request, options) => {
            launches += 1;

            const [watch] = await fx.db((tx) =>
              new BashMonitorStore(tx).list(scoped),
            );

            expect(watch).toMatchObject({
              state: 'starting',
              stdoutBaseline: 0,
              stderrBaseline: 0,
              observeAt: null,
            });

            const rows = await fx.db((tx) =>
              new ChatJobsRepository(tx).listByChat(
                scoped.chatId,
                scoped.ownerUserId,
              ),
            );

            expect(rows).toMatchObject([
              { id: watch.jobId, daemonJobId: request.jobId },
            ]);

            return session.client.createJob(request, options);
          },
        },
      }),
    );

    const started = await fx.launch(ownerRun, [
      call('watched-launch', 'bash', {
        cwd: fx.directory,
        command:
          "printf 'monitor stderr marker\\n' >&2; until test -f release; do sleep 0.1; done; exit 1",
        async: true,
        monitor: true,
      }),
      answer('The job is running.'),
    ]);

    const jobs = () =>
      fx.db((tx) =>
        new ChatJobsRepository(tx).listByChat(started.chatId, fx.userId),
      );

    const watches = () =>
      fx.db((tx) =>
        new BashMonitorStore(tx).list({
          chatId: started.chatId,
          ownerUserId: fx.userId,
        }),
      );

    try {
      await waitFor(
        () =>
          Promise.resolve(
            started
              .prompts()
              .find((request) =>
                request.some(
                  (text) =>
                    text.includes(
                      'job://bash-1/stderr captured bytes [0, 22):',
                    ) && text.includes('\nmonitor stderr marker'),
                ),
              ),
          ),
        30_000,
        'the model request to contain new stderr before exit',
      );
      expect(await jobs()).toMatchObject([{ state: 'running' }]);
      expect(await watches()).toMatchObject([
        {
          state: 'active',
          stdoutBaseline: 0,
          stderrBaseline: 0,
          stderrReported: 22,
        },
      ]);
    } finally {
      binding.mockRestore();
      await writeFile(release, '');
    }

    expect(launches).toBe(1);

    await waitFor(
      async () => (await jobs()).find(({ state }) => state === 'failed'),
      20_000,
      'ordinary job settlement',
    );
    await waitFor(
      () =>
        Promise.resolve(
          started
            .prompts()
            .find((request) =>
              request.some(
                (text) =>
                  text.includes('producer="job"') &&
                  text.includes('job://bash-1'),
              ),
            ),
        ),
      20_000,
      'the model request with the ordinary job settlement',
    );
  });

  it('starts from live stdout and reports later output without replaying a withdrawn batch', async () => {
    const ownerRun = await seedSelected();
    const scope = { chatId: ownerRun.chatId, ownerUserId: fx.userId };
    const connector = fx.harness.moduleRef.get(MachineConnector);

    const jobs = () =>
      fx.db((tx) =>
        new ChatJobsRepository(tx).listByChat(scope.chatId, scope.ownerUserId),
      );

    const watches = () => fx.db((tx) => new BashMonitorStore(tx).list(scope));
    const release = (name: string) => writeFile(join(fx.directory, name), '');
    const answerGate = Promise.withResolvers<void>();

    const started = await fx.launch(
      ownerRun,
      [
        call('unwatched-launch', 'bash', {
          cwd: fx.directory,
          command:
            "printf 'earlier\\n'; until test -f withdrawn-stdout; do sleep 0.1; done; printf 'discard\\n'; until test -f later-stdout; do sleep 0.1; done; printf 'retained\\n'; until test -f finish-stdout; do sleep 0.1; done",
          async: true,
        }),
        call('standalone-watch', 'monitor', { path: 'job://bash-1' }),
        answer('The watch is armed.'),
      ],
      async (index) => {
        if (index === 1) {
          await waitFor(
            async () => {
              const [job] = await jobs();

              if (!job) return undefined;
              const sample = await observeBashJob(connector, job);

              return sample.state === 'running' && sample.position.stdout === 8
                ? sample
                : undefined;
            },
            10_000,
            'the Machine to capture the baseline',
          );
        }

        if (index === 2) await answerGate.promise;
      },
    );

    const noticeRequests = () => started.prompts().flat();

    try {
      const watch = await waitFor(
        async () => (await watches())[0],
        15_000,
        'standalone monitor to arm',
      );

      expect(watch).toMatchObject({
        stdoutBaseline: 8,
        stdoutReported: 8,
        batchId: null,
      });
      await release('withdrawn-stdout');

      const withdrawn = await waitFor(
        async () => (await watches())[0]?.batchId ?? undefined,
        15_000,
        'withdrawable progress',
      );

      const { moduleRef, tenantDb, dispatch } = fx.harness;

      const deliveries = new ChatDeliveriesService(
        tenantDb,
        moduleRef.get(ModelsService),
        moduleRef.get(InstanceConfigService),
        dispatch,
        moduleRef.get(RunWaitService),
        moduleRef.get(MONITOR_SOURCE),
      );

      await expect(
        deliveries.withdraw(scope.chatId, withdrawn, scope.ownerUserId),
      ).resolves.toMatchObject({ item: { state: 'withdrawn', parts: [] } });
      await release('later-stdout');
      await waitFor(
        async () => {
          const [current] = await watches();

          return current?.batchId && current.batchId !== withdrawn
            ? current
            : undefined;
        },
        15_000,
        'distinct later progress',
      );
      answerGate.resolve();
      await fx.terminal(ownerRun.runId);
      fx.harness.models.register(ownerRun.modelId, {
        kind: 'step-script',
        steps: [answer('Settled.')],
      });

      const notice = await waitFor(
        () =>
          Promise.resolve(
            noticeRequests().find((text) =>
              text.includes('job://bash-1/stdout captured bytes [16, 25):'),
            ),
          ),
        30_000,
        'later stdout in the model request',
      );

      expect(notice).toContain('\nretained');
      expect(notice).not.toContain('earlier');
      expect(notice).not.toContain('discard');
      expect(await fx.itemState(withdrawn)).toMatchObject({
        state: 'withdrawn',
        parts: [],
      });
      expect(await jobs()).toMatchObject([{ state: 'running' }]);
    } finally {
      answerGate.resolve();
      await Promise.all(
        ['withdrawn-stdout', 'later-stdout', 'finish-stdout'].map(release),
      );
    }

    await waitFor(
      () =>
        Promise.resolve(
          noticeRequests().find(
            (text) =>
              text.includes('producer="job"') && text.includes('job://bash-1'),
          ),
        ),
      20_000,
      'ordinary settlement after withdrawal',
    );
  });

  it.each(['denied', 'expired'] as const)(
    'drops first disclosure after the watch is %s during an excerpt read',
    async (reason) => {
      const ownerRun = await seedSelected();

      const observer =
        fx.harness.moduleRef.get<BashMonitorObserver>(BashMonitorObserver);

      const reads = observer.readExcerpt;
      const allows = observer.allowsSource;
      let revoked = false;

      const gate = vi
        .spyOn(observer, 'allowsSource')
        .mockImplementation(
          (job) =>
            (job.chatId !== ownerRun.chatId ||
              !revoked ||
              reason !== 'denied') &&
            allows(job),
        );

      const sample = vi
        .spyOn(observer, 'readExcerpt')
        .mockImplementation(async (job, range) => {
          const output = await reads(job, range);

          if (job.chatId === ownerRun.chatId) {
            revoked = true;

            if (reason === 'expired') {
              await fx.db((tx) =>
                tx
                  .update(bashMonitors)
                  .set({ expiresAt: new Date(0) })
                  .where(eq(bashMonitors.jobId, job.id)),
              );
            }
          }

          return output;
        });

      const release = join(fx.directory, `release-${reason}`);

      try {
        const started = await fx.launch(ownerRun, [
          call('watched-revocation', 'bash', {
            cwd: fx.directory,
            command: `printf 'opaque progress marker\\n'; until test -f release-${reason}; do sleep 0.1; done`,
            async: true,
            monitor: true,
          }),
          answer('The job is running.'),
        ]);

        await fx.terminal(started.runId);

        const host = await waitFor(
          async () => {
            const rows = await fx.db((tx) =>
              new RunsRepository(tx).findByChatId(started.chatId, fx.userId),
            );

            return rows.find(
              (run) => run.id !== started.runId && run.status === 'completed',
            );
          },
          30_000,
          'monitor Run to release the Chat after revocation',
        );

        expect(revoked).toBe(true);
        const scope = { chatId: started.chatId, ownerUserId: fx.userId };

        const watchers = await fx.harness.moduleRef
          .get<BashMonitorService>(BashMonitorService)
          .inspect(scope);

        expect(watchers).toHaveLength(1);
        expect(watchers[0]?.state).toBe(reason);

        if (reason === 'denied')
          expect(Object.keys(watchers[0] ?? {}).sort()).toEqual([
            'id',
            'state',
          ]);
        expect(await fx.types(host.id)).not.toContain('model.requested');
        expect(
          (await fx.messages(started.chatId)).some(
            ({ inReplyTo }) => inReplyTo === host.messageId,
          ),
        ).toBe(false);
        expect(
          started
            .prompts()
            .filter(
              (prompt) =>
                prompt[0] ===
                `system:Harness prompt for ${ownerRun.noticeModel}`,
            )
            .flat()
            .join('\n'),
        ).not.toContain('Bash job progress for');
        expect(await fx.items(started.chatId)).toEqual([]);
      } finally {
        sample.mockRestore();
        gate.mockRestore();
        await writeFile(release, '');
      }
    },
  );

  it.each(['not eligible', 'denied'] as const)(
    'leaves normal settlement independent of a monitor batch that is %s',
    async (reason) => {
      const ownerRun = await seedSelected();
      const { chatId, runId, noticeModel } = ownerRun;
      await fx.db((tx) =>
        new RunsRepository(tx).markFinished(runId, fx.userId, 'completed'),
      );

      const { row, job, batchId } = await seedProgress(chatId, runId, {
        future: reason === 'not eligible',
        selector: noticeModel,
      });

      const { moduleRef } = fx.harness;
      const admission = moduleRef.get(BashMonitorService);
      const observer = moduleRef.get(BashMonitorObserver);
      const excerpt = mockExcerpt();
      const allows = observer.allowsSource;

      const gate = vi
        .spyOn(observer, 'allowsSource')
        .mockImplementation(
          (source) =>
            (reason !== 'denied' || source.id !== job.id) && allows(source),
        );

      const getRuns = () =>
        fx.db((tx) => new RunsRepository(tx).findByChatId(chatId, fx.userId));

      try {
        if (reason === 'denied') {
          await admission.handle({
            id: row.id,
            chatId,
            ownerUserId: fx.userId,
            kind: 'deliver',
            due: row.eligibleAt?.getTime() ?? 0,
          });
          expect(await getRuns()).toHaveLength(1);
          expect(await fx.itemState(batchId)).toMatchObject({
            state: 'withdrawn',
          });
        }

        await settleSource(job);
        const host = (await getRuns()).find(({ id }) => id !== runId);

        if (!host) throw new Error('ordinary settlement did not create a Run');
        await fx.terminal(host.id);
        expect(await fx.types(host.id)).toContain('model.requested');
        expect(excerpt).not.toHaveBeenCalled();
        expect(await fx.itemState(batchId)).toMatchObject({
          state: reason === 'denied' ? 'withdrawn' : 'pending',
        });
        await expect(
          fx.db((tx) => new BashMonitorStore(tx).find(row)),
        ).resolves.toMatchObject({
          state: reason === 'denied' ? 'denied' : 'settled',
          observeAt: null,
        });
        expect(
          (await fx.items(chatId)).some(({ producer }) => producer === 'job'),
        ).toBe(false);
      } finally {
        gate.mockRestore();
        excerpt.mockRestore();
      }
    },
  );

  it.each(['jobs', 'quota'] as const)(
    'leaves eligible progress pending during a %s wait',
    async (kind) => {
      const { chatId, runId } = await seedSelected();
      const userId = fx.userId;
      const attemptId = crypto.randomUUID();
      const { row, job, batchId } = await seedProgress(chatId, runId);
      await fx.db((tx) =>
        tx
          .update(runs)
          .set({
            status: kind === 'jobs' ? 'running_tool' : 'running_model',
            activeAttemptId: attemptId,
          })
          .where(eq(runs.id, runId)),
      );
      const { moduleRef } = fx.harness;
      const waits = moduleRef.get(RunWaitService);
      const deadline = new Date(Date.now() + 3_600_000).toISOString();
      const scope = { chatId, runId, userId, attemptId };

      const suspended =
        kind === 'jobs'
          ? await waits.suspend({
              ...scope,
              toolCallId: job.toolCallId,
              toolInput: { jobs: ['job://bash-1'], timeout: 3600 },
              jobIds: [job.id],
              deadline,
              parts: [{ type: 'tool-call', id: job.toolCallId }],
              steps: { [job.toolCallId]: 0 },
            })
          : await waits.suspendForQuota({
              ...scope,
              awaiting: {
                kind: 'quota',
                failureClass: 'quota_exhausted',
                resetsAt: deadline,
                wakeAt: deadline,
                resumeAt: 'request',
                waitCount: 1,
              },
              parts: [],
              steps: {},
            });

      expect(suspended).toEqual({ kind: 'suspended' });
      const before = await fx.run(runId);
      const monitor = moduleRef.get(BashMonitorService);

      await monitor.handle({
        id: row.id,
        chatId,
        ownerUserId: userId,
        kind: 'deliver',
        due: row.eligibleAt?.getTime() ?? 0,
      });
      expect(await fx.run(runId)).toEqual(before);
      expect(await fx.itemState(batchId)).toMatchObject({
        state: 'pending',
        runId: null,
        deliveredMessageId: null,
      });
      await expect(
        monitor.inspect({ chatId, ownerUserId: userId }),
      ).resolves.toMatchObject([
        { delayReason: kind === 'jobs' ? 'awaiting_jobs' : 'awaiting_quota' },
      ]);
      expect(await fx.types(runId)).not.toContain('model.requested');
    },
  );

  it('delivers after an ordinary tool step without spending another automatic wake', async () => {
    const owner = await seedSelected();
    const file = join(fx.directory, 'safe-live-boundary');
    await writeFile(file, 'read is ordinary work');
    const excerpt = mockExcerpt();

    try {
      const started = await fx.launch(
        owner,
        [
          call('boundary-read', 'read', { path: file }),
          answer('Saw progress.'),
        ],
        async (index) => {
          if (index === 0)
            await seedProgress(owner.chatId, owner.runId, { debit: true });
        },
      );

      expect((await fx.terminal(owner.runId)).status).toBe('completed');
      const prompts = started.prompts();
      const text = 'job://bash-1/stdout captured bytes [0, 7):';
      expect(prompts[0]?.some((part) => part.includes(text))).toBe(false);
      expect(prompts[1]?.some((part) => part.includes(text))).toBe(true);
      expect(await fx.items(owner.chatId)).toEqual([]);
    } finally {
      excerpt.mockRestore();
    }
  });

  it.each([false, true])(
    'uses the rolling wake allowance at the final answer (already debited: %s)',
    async (debit) => {
      const ownerRun = await seedSelected();
      const excerpt = mockExcerpt();

      try {
        const started = await fx.launch(
          ownerRun,
          [answer('Initial answer.'), answer('Saw progress.')],
          async (index) => {
            if (index === 0)
              await seedProgress(ownerRun.chatId, ownerRun.runId, { debit });
          },
        );

        await fx.terminal(ownerRun.runId);
        expect(
          started
            .prompts()
            .flat()
            .some((text) =>
              text.includes('job://bash-1/stdout captured bytes [0, 7):'),
            ),
        ).toBe(!debit);
        expect(
          (await fx.items(ownerRun.chatId)).some(
            ({ producer }) => producer === 'monitor',
          ),
        ).toBe(debit);
      } finally {
        excerpt.mockRestore();
      }
    },
  );

  it.each(['read-only', 'bypass'] as const)(
    'uses the last Owner mode (%s), not the last host Run mode',
    async (mode) => {
      const ownerRun = await seedSelected();
      const scope = { chatId: ownerRun.chatId, ownerUserId: fx.userId };

      const prior = await fx.db(async (tx) => {
        const repository = new RunsRepository(tx);
        await tx
          .update(runs)
          .set({ permissionMode: mode })
          .where(eq(runs.id, ownerRun.runId));
        await repository.markFinished(ownerRun.runId, fx.userId, 'completed');

        const host = await new MessagesRepository(tx).create({
          chatId: scope.chatId,
          role: 'user',
          senderUserId: null,
          parts: [],
        });

        const run = await repository.create({
          chatId: scope.chatId,
          userId: fx.userId,
          messageId: host.id,
          modelId: ownerRun.noticeModel,
          permissionMode: 'default',
        });

        await new RunEventsRepository(tx).append(run.id, 'run.created', {
          chatId: scope.chatId,
          messageId: host.id,
        });
        await repository.markFinished(run.id, fx.userId, 'completed');

        return run;
      });

      const { row } = await seedProgress(scope.chatId, prior.id);
      const excerpt = mockExcerpt();

      try {
        await fx.harness.moduleRef
          .get<BashMonitorService>(BashMonitorService)
          .handle({
            ...scope,
            id: row.id,
            kind: 'deliver',
            due: row.eligibleAt?.getTime() ?? 0,
          });

        const triggered = await waitFor(
          async () => {
            const latest = await fx.db((tx) =>
              new RunsRepository(tx).findLatestByChatId(
                scope.chatId,
                fx.userId,
              ),
            );

            return latest?.id !== prior.id ? latest : undefined;
          },
          5000,
          'the monitor Run to be admitted',
        );

        expect(triggered).toMatchObject({
          modelId: ownerRun.noticeModel,
          permissionMode: mode === 'bypass' ? 'default' : mode,
        });
        await fx.terminal(triggered.id);
      } finally {
        excerpt.mockRestore();
      }
    },
  );
});
