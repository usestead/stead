import { InstanceConfigService } from '../instance-config/instance-config.service';
import { access, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { MachineConnector } from '../machines/machine-connector.service';
import { BashMonitorObserver } from '../jobs/bash-monitor-observer.service';
import { BashMonitorService } from '../jobs/bash-monitor.service';
import { MonitorRegistry } from './monitor-registry';
import { MonitorService } from './monitor.service';
import { settleBashJob } from '../jobs/bash-registry/bash-job-store';
import { JobNoticeRunService } from './job-notice-run.service';
import { MonitorRunService } from './monitor-run.service';
import { notifyRunControl } from './run-control';
import { RunSettlement } from './execution/run-settlement.service';
import { RunsRepository } from './runs-repository';
import { chatDeliveries, monitorWakes, runs } from '../db/schema';
import {
  insertBashMonitors,
  updateBashMonitors,
} from '../testing/bash-monitor-rows';
import { and, eq, ne } from 'drizzle-orm';
import { newChatJob } from '../testing/chat-job-rows';
import { debitMonitorWake } from './job-notices/monitor-wake-allowance';
import { ChatsRepository, MessagesRepository } from '../chats/chats-repository';
import { BashMonitorStore } from '../jobs/bash-registry/bash-monitor-store';
import { observeBashJob } from '../jobs/bash-registry/bash-monitor-capture';
import { ChatDeliveriesRepository } from '../chats/chat-deliveries.repository';
import { ChatDeliveriesService } from '../chats/deliveries/chat-deliveries.service';
import { ChatCommandsService } from '../chats/commands/chat-commands.service';
import { ModelsService } from '../models/models.service';
import { ProviderFailure } from '../models/provider-failure';
import { estimateModelRequestTokens } from '../compaction/compaction';
import { CompactionService } from '../compaction/compaction.service';
import { CompactionTrigger } from './execution/compaction-trigger.service';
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

  async function seedSelected(text?: string) {
    const ownerRun = await fx.seed(text);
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
    options: {
      future?: boolean;
      debit?: boolean;
      selector?: string;
      seq?: number;
    } = {},
  ) {
    const ownerUserId = fx.userId;

    return fx.db(async (tx) => {
      const job = await new ChatJobsRepository(tx).insert(
        newChatJob({
          chatId,
          ownerUserId,
          seq: options.seq ?? 1,
          runId,
          ...(options.selector !== undefined && {
            settings: { selector: options.selector, permissionMode: 'default' },
          }),
        }),
      );

      const batchId = crypto.randomUUID();
      const now = new Date();

      const [row] = await insertBashMonitors(tx, {
        chatId,
        ownerUserId,
        jobId: job.id,
        state: 'active',
        expiresAt: new Date(now.getTime() + 120_000),
        stdoutObserved: 7,
        batchId,
        eligibleAt: new Date(now.getTime() + (options.future ? 60_000 : -1000)),
      });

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

  async function startIdleMonitor(
    row: Awaited<ReturnType<typeof seedProgress>>['row'],
    previousId: string,
  ) {
    await fx.harness.moduleRef
      .get<BashMonitorService>(BashMonitorService)
      .handle({
        id: row.id,
        chatId: row.chatId,
        ownerUserId: row.ownerUserId,
        kind: 'deliver',
        due: row.eligibleAt?.getTime() ?? 0,
      });

    return waitFor(
      async () => {
        const latest = await fx.db((tx) =>
          new RunsRepository(tx).findLatestByChatId(
            row.chatId,
            row.ownerUserId,
          ),
        );

        return latest?.id !== previousId ? latest : undefined;
      },
      5000,
      'idle monitor Run admission',
    );
  }

  function setPreflightWindow(
    modelId: string,
    headroom: number,
    afterDecision?: () => Promise<void>,
  ) {
    const { moduleRef, tenantDb } = fx.harness;
    const config = moduleRef.get<InstanceConfigService>(InstanceConfigService);
    const trigger = new CompactionTrigger(tenantDb, config);

    return vi
      .spyOn(
        moduleRef.get<CompactionTrigger>(CompactionTrigger),
        'evaluateCompactionTrigger',
      )
      .mockImplementation(async (input) => {
        if (input.run.client.model !== modelId)
          return trigger.evaluateCompactionTrigger(input);

        Object.assign(input.run.client, {
          contextWindowTokens:
            estimateModelRequestTokens({
              ...input.prepared,
              media: input.media,
            }) +
            (config.config.runs.maxOutputTokens ?? 0) +
            headroom,
        });

        const decision = await trigger.evaluateCompactionTrigger(input);
        await afterDecision?.();

        return decision;
      });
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

    const jobs = () =>
      fx.db((tx) =>
        new ChatJobsRepository(tx).listByChat(
          scoped.chatId,
          scoped.ownerUserId,
        ),
      );

    const watches = () => fx.db((tx) => new BashMonitorStore(tx).list(scoped));
    let started: Awaited<ReturnType<typeof fx.launch>>;

    try {
      started = await fx.launch(ownerRun, [
        call('watched-launch', 'bash', {
          cwd: fx.directory,
          command:
            "printf 'monitor stderr marker\\n' >&2; until test -f release; do sleep 0.1; done; exit 1",
          async: true,
          monitor: true,
        }),
        answer('The job is running.'),
      ]);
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
        moduleRef.get<InstanceConfigService>(InstanceConfigService),
        dispatch,
        moduleRef.get(RunWaitService),
        moduleRef.get(MonitorRegistry),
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
                updateBashMonitors(
                  tx,
                  { jobId: job.id },
                  { expiresAt: new Date(0) },
                ),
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
          .get<MonitorService>(MonitorService)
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
      const admission = moduleRef.get<BashMonitorService>(BashMonitorService);
      const observer = moduleRef.get<BashMonitorObserver>(BashMonitorObserver);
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
      const monitor = moduleRef.get<BashMonitorService>(BashMonitorService);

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
        moduleRef.get(MonitorService).inspect({ chatId, ownerUserId: userId }),
      ).resolves.toMatchObject([
        { delayReason: kind === 'jobs' ? 'awaiting_jobs' : 'awaiting_quota' },
      ]);
      expect(await fx.types(runId)).not.toContain('model.requested');
    },
  );

  it.each([false, true])(
    'answers after a tool step even if assigned progress expires (expired: %s)',
    async (expires) => {
      const owner = await seedSelected();
      const file = join(fx.directory, 'safe-live-boundary');
      await writeFile(file, 'read is ordinary work');

      const excerpt = mockExcerpt().mockImplementationOnce(async (job) => {
        if (expires) {
          await fx.db((tx) =>
            updateBashMonitors(
              tx,
              { jobId: job.id },
              { expiresAt: new Date(0) },
            ),
          );
        }

        return {
          text: 'sample!',
          reportedThrough: 7,
          unavailable: false,
          omitted: false,
        };
      });

      try {
        const started = await fx.launch(
          owner,
          [
            call('boundary-read', 'read', { path: file }),
            answer('Answered after the read.'),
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
        expect(prompts[1]?.some((part) => part.includes(text))).toBe(!expires);
        expect(await fx.lines(owner.chatId)).toContain(
          'assistant:Answered after the read.',
        );
        expect(await fx.items(owner.chatId)).toEqual([]);
      } finally {
        excerpt.mockRestore();
      }
    },
  );

  it('Monitor progress does not promote a foreground tool call', async () => {
    const owner = await seedSelected();
    const { chatId, runId } = owner;
    const started = join(fx.directory, 'foreground-started');
    const end = join(fx.directory, 'foreground-end');
    const excerpt = mockExcerpt();

    try {
      const launched = await fx.launch(owner, [
        call('foreground', 'bash', {
          cwd: fx.directory,
          command: `touch ${started}; until test -f ${end}; do sleep 0.1; done; echo finished`,
        }),
        answer('Answered after the command.'),
      ]);

      await waitFor(
        () =>
          access(started).then(
            () => true,
            () => undefined,
          ),
        20_000,
        'the foreground command to start',
      );
      await seedProgress(chatId, runId, { seq: 2 });

      // A progress notice sends no signal, so the test sends one: the check of
      // the worker finds nothing for which a call returns early. Only the first
      // check counts: after a wrong yield, the next step finds nothing pending.
      const check = vi.spyOn(
        ChatDeliveriesRepository.prototype,
        'hasPendingSteering',
      );

      try {
        await fx.db((tx) => notifyRunControl(tx, { runId, kind: 'steer' }));
        await vi.waitFor(
          () =>
            expect(
              check.mock.settledResults.find(
                (_, index) => check.mock.calls[index]?.[0].chatId === chatId,
              ),
            ).toEqual({ type: 'fulfilled', value: false }),
          10_000,
        );
      } finally {
        check.mockRestore();
      }

      await writeFile(end, '');

      expect((await fx.terminal(runId)).status).toBe('completed');

      const completed = (await fx.events(runId)).find(
        ({ eventType }) => eventType === 'tool.completed',
      )?.payload;

      expect(completed).toMatchObject({ output: { stdout: 'finished\n' } });
      expect(completed).not.toHaveProperty('output.backgrounded');
      expect(launched.prompts()[1]?.join('\n')).toContain(
        'job://bash-2/stdout captured bytes [0, 7):',
      );
    } finally {
      await writeFile(end, '');
      excerpt.mockRestore();
    }
  });

  it('still answers an Owner steer when its assigned monitor is stopped before dispatch', async () => {
    const owner = await seedSelected();
    const scope = { chatId: owner.chatId, ownerUserId: fx.userId };
    const text = 'Answer this Owner steer even without monitor progress.';

    const { row, batchId } = await seedProgress(owner.chatId, owner.runId, {
      future: true,
    });

    const { moduleRef } = fx.harness;
    const observer = moduleRef.get<BashMonitorObserver>(BashMonitorObserver);

    const excerpt = vi
      .spyOn(observer, 'readExcerpt')
      .mockImplementation(async () => {
        // The boundary has already moved the Run, but no excerpt was disclosed.
        await moduleRef.get<MonitorService>(MonitorService).stop(scope, row.id);

        return {
          text: 'do not disclose',
          reportedThrough: 7,
          omitted: false,
          unavailable: false,
        };
      });

    try {
      const started = await fx.launch(
        owner,
        [answer('Initial answer.'), answer('Answered the steer.')],
        async (index) => {
          if (index !== 0) return;

          await fx.storeItems(owner.chatId, [text]);
          await fx.db((tx) =>
            updateBashMonitors(tx, { id: row.id }, { eligibleAt: new Date() }),
          );
        },
      );

      expect((await fx.terminal(owner.runId)).status).toBe('completed');
      expect(started.prompts()[1]?.join(' ')).toContain(text);
      expect(await fx.lines(owner.chatId)).toContain(
        'assistant:Answered the steer.',
      );
      expect(await fx.itemState(batchId)).toMatchObject({ state: 'withdrawn' });
      expect(started.prompts().flat().join(' ')).not.toContain(
        'do not disclose',
      );
    } finally {
      excerpt.mockRestore();
    }
  });

  it('inspects retained monitors with one scoped binding query and keeps denied sources opaque', async () => {
    const { chatId, runId } = await fx.seed();
    const scope = { chatId, ownerUserId: fx.userId };

    const watches = await fx.db(async (tx) => {
      const jobs = new ChatJobsRepository(tx);

      const bindings = await Promise.all(
        [1, 2, 3].map((seq) =>
          jobs.insert(newChatJob({ ...scope, runId, seq })),
        ),
      );

      return insertBashMonitors(
        tx,
        bindings.map(({ id }) => ({
          ...scope,
          jobId: id,
          state: 'stopped' as const,
          expiresAt: new Date(Date.now() + 60_000),
        })),
      );
    });

    const { moduleRef } = fx.harness;
    const byId = vi.spyOn(ChatJobsRepository.prototype, 'findById');

    const bulk = vi.spyOn(
      ChatJobsRepository.prototype,
      'listBackgroundBindings',
    );

    const policy = vi
      .spyOn(moduleRef.get(BashMonitorObserver), 'allowsSource')
      .mockImplementation(({ seq }) => seq !== 2);

    try {
      const views = await moduleRef.get(MonitorService).inspect(scope);
      expect(views).toHaveLength(3);
      expect(views.find(({ id }) => id === watches[1].id)).toEqual({
        id: watches[1].id,
        state: 'denied',
      });
      expect(bulk).toHaveBeenCalledOnce();
      expect(byId).not.toHaveBeenCalled();
    } finally {
      bulk.mockRestore();
      byId.mockRestore();
      policy.mockRestore();
    }
  });

  it('publishes the prepared prefix once and schedules bytes observed during the read', async () => {
    const owner = await seedSelected();
    const { chatId, runId } = owner;
    const { row, batchId } = await seedProgress(chatId, runId);

    const excerpt = mockExcerpt()
      .mockImplementationOnce(async () => {
        await fx.db((tx) =>
          updateBashMonitors(tx, { id: row.id }, { stdoutObserved: 13 }),
        );

        return {
          text: 'prefix!',
          reportedThrough: 7,
          unavailable: false,
          omitted: false,
        };
      })
      .mockResolvedValue({
        text: 'suffix',
        reportedThrough: 13,
        unavailable: false,
        omitted: false,
      });

    try {
      const started = await fx.launch(owner, [answer('Saw the prefix.')]);
      await fx.terminal(runId);
      expect(started.prompts()[0]?.join(' ')).toContain('[0, 7):');
      expect(await fx.itemState(batchId)).toMatchObject({ state: 'delivered' });

      const delivered = await waitFor(
        async () => {
          const [item] = await fx.db((tx) =>
            tx
              .select()
              .from(chatDeliveries)
              .where(
                and(
                  eq(chatDeliveries.chatId, chatId),
                  eq(chatDeliveries.producer, 'monitor'),
                  eq(chatDeliveries.senderRef, row.id),
                  ne(chatDeliveries.id, batchId),
                ),
              ),
          );

          return item?.state === 'delivered' ? item : undefined;
        },
        20_000,
        'successor monitor batch to deliver',
      );

      expect(delivered.runId).not.toBeNull();
      expect(
        excerpt.mock.calls.map(([, range]) => [range.start, range.end]),
      ).toEqual([
        [0, 7],
        [7, 13],
      ]);
      const history = JSON.stringify(await fx.messages(chatId));
      expect(history.match(/captured bytes \[0, 7\)/g)).toHaveLength(1);
      expect(history.match(/captured bytes \[7, 13\)/g)).toHaveLength(1);
      expect(
        await fx.db((tx) => new BashMonitorStore(tx).find(row)),
      ).toMatchObject({ stdoutReported: 13, batchId: null });

      if (delivered.runId) await fx.terminal(delivered.runId);
    } finally {
      excerpt.mockRestore();
    }
  });

  it.each(['steer', 'cancel'] as const)(
    'honors a new %s when an optional continuation loses its progress',
    async (action) => {
      const owner = await seedSelected();
      const { chatId, runId } = owner;
      const scope = { chatId, ownerUserId: fx.userId };
      const { row } = await seedProgress(chatId, runId, { future: true });
      const text = 'Answer the steer admitted during monitor retirement.';
      const { moduleRef } = fx.harness;
      const monitors = moduleRef.get<MonitorRunService>(MonitorRunService);
      const race = vi.spyOn(monitors, 'prepare');
      let racedTrigger: string | undefined;

      try {
        const started = await fx.launch(
          owner,
          [answer('Initial answer.'), answer('Answered the new steer.')],
          async (index) => {
            if (index !== 0) return;

            await fx.db((tx) =>
              updateBashMonitors(
                tx,
                { id: row.id },
                { eligibleAt: new Date() },
              ),
            );

            race.mockImplementationOnce(async (run) => {
              racedTrigger = run.userMessage.id;
              await moduleRef
                .get<MonitorService>(MonitorService)
                .stop(scope, row.id);

              if (action === 'steer') {
                await fx.storeItems(chatId, [text]);
              } else {
                await fx.db((tx) =>
                  new RunsRepository(tx).requestCancel(runId, fx.userId),
                );
              }

              race.mockRestore();

              return monitors.prepare(run);
            });
          },
        );

        const terminal = await fx.terminal(runId);
        expect(racedTrigger).toBeDefined();
        expect(racedTrigger).not.toBe(owner.userMessage.id);

        if (action === 'steer') {
          expect(terminal.status).toBe('completed');
          expect(started.prompts()[1]?.join(' ')).toContain(text);
          expect(await fx.lines(chatId)).toContain(
            'assistant:Answered the new steer.',
          );
        } else {
          expect(terminal.status).toBe('cancelled');
          expect(started.prompts()).toHaveLength(1);
          expect(await fx.types(runId)).toContain('run.cancelled');
          expect(await fx.types(runId)).not.toContain('run.completed');
        }
      } finally {
        race.mockRestore();
      }
    },
  );

  it.each([false, true])(
    'promotes an Owner compact steer when an idle monitor retires (settlement: %s)',
    async (settling) => {
      const owner = await seedSelected(
        'History to compact after the monitor retires.',
      );

      await fx.launch(owner, [answer('Prior reply to summarize.')]);
      expect((await fx.terminal(owner.runId)).status).toBe('completed');

      const { row, job } = await seedProgress(owner.chatId, owner.runId, {
        selector: owner.modelId,
      });

      const { moduleRef, models } = fx.harness;
      const monitors = moduleRef.get(MonitorRunService);
      const prepare = vi.spyOn(monitors, 'prepare');
      let itemId: string | undefined;
      const callsBefore = models.prompts.length;

      prepare.mockImplementationOnce(async () => {
        await moduleRef.get(MonitorService).stop(row, row.id);

        if (settling) await settleSource(job);
        [itemId] = await fx.storeItems(owner.chatId, ['/compact']);

        if (!itemId) throw new Error('test compact item was not stored');

        await fx.db((tx) =>
          tx
            .update(chatDeliveries)
            .set({
              settings: {
                selector: owner.noticeModel,
                permissionMode: 'default',
              },
            })
            .where(eq(chatDeliveries.id, itemId ?? '')),
        );

        return [];
      });

      try {
        const monitoring = await startIdleMonitor(row, owner.runId);
        expect((await fx.terminal(monitoring.id)).status).toBe('completed');

        const getRuns = () =>
          fx.db((tx) =>
            new RunsRepository(tx).findByChatId(owner.chatId, fx.userId),
          );

        const compact = await waitFor(
          async () =>
            (await getRuns()).find(({ kind }) => kind === 'compaction'),
          10_000,
          'Owner compact Run',
        );

        expect((await fx.terminal(compact.id)).status).toBe('completed');
        expect(await fx.types(monitoring.id)).not.toContain('model.requested');

        if (settling) {
          const settlement = await waitFor(
            async () =>
              (await getRuns()).find(
                ({ id, kind }) =>
                  kind === 'turn' && id !== owner.runId && id !== monitoring.id,
              ),
            10_000,
            'ordinary notice Run after compaction',
          );

          expect(settlement.modelId).toBe(owner.modelId);
          expect((await fx.terminal(settlement.id)).status).toBe('completed');
        } else {
          expect(models.prompts.slice(callsBefore)).toHaveLength(1);

          const trigger = (await fx.messages(owner.chatId)).find(
            ({ id }) => id === monitoring.messageId,
          );

          if (!trigger) throw new Error('test monitor trigger is missing');
          await expect(
            fx.db((tx) =>
              new RunsRepository(
                tx,
              ).findMostRecentDispatchedByChatMessageSequence(
                owner.chatId,
                fx.userId,
                { beforeSeq: trigger.seq + 1 },
              ),
            ),
          ).resolves.toMatchObject({ run: { id: owner.runId } });
        }

        expect(await fx.itemState(itemId ?? '')).toMatchObject({
          state: 'delivered',
          runId: compact.id,
        });
        expect(
          (await fx.messages(owner.chatId)).some(
            ({ role }) => role === 'checkpoint',
          ),
        ).toBe(true);
      } finally {
        prepare.mockRestore();
      }
    },
  );

  it('keeps an empty monitor Run out of the dispatch baseline after its batch moves', async () => {
    const owner = await seedSelected();
    await fx.launch(owner, [answer('Original dispatch.')]);
    expect((await fx.terminal(owner.runId)).status).toBe('completed');
    const { row, batchId } = await seedProgress(owner.chatId, owner.runId);

    const monitorRuns =
      fx.harness.moduleRef.get<MonitorRunService>(MonitorRunService);

    const prepare = vi.spyOn(monitorRuns, 'prepare').mockResolvedValueOnce([]);
    const excerpt = mockExcerpt();

    try {
      const empty = await startIdleMonitor(row, owner.runId);
      expect((await fx.terminal(empty.id)).status).toBe('completed');
      expect(await fx.types(empty.id)).not.toContain('model.requested');
      expect(await fx.itemState(batchId)).toMatchObject({
        state: 'pending',
        runId: empty.id,
      });
      await fx.db((tx) =>
        tx.delete(monitorWakes).where(eq(monitorWakes.chatId, owner.chatId)),
      );
      const successor = await startIdleMonitor(row, empty.id);
      expect((await fx.terminal(successor.id)).status).toBe('completed');
      expect(await fx.itemState(batchId)).toMatchObject({
        state: 'delivered',
        runId: successor.id,
      });

      const trigger = (await fx.messages(owner.chatId)).find(
        ({ id }) => id === successor.messageId,
      );

      if (!trigger) throw new Error('test successor trigger is missing');
      await expect(
        fx.db((tx) =>
          new RunsRepository(tx).findMostRecentDispatchedByChatMessageSequence(
            owner.chatId,
            fx.userId,
            { beforeSeq: trigger.seq },
          ),
        ),
      ).resolves.toMatchObject({ run: { id: owner.runId } });
    } finally {
      prepare.mockRestore();
      excerpt.mockRestore();
    }
  });

  it('rolls back empty monitor completion if the ordinary handoff fails', async () => {
    const { runId } = await fx.seed();
    const { moduleRef } = fx.harness;
    const attemptId = crypto.randomUUID();
    await fx.db((tx) =>
      new RunsRepository(tx).markStarted(runId, fx.userId, { attemptId }),
    );
    let uncommittedStatus: string | undefined;

    const recheck = vi
      .spyOn(
        moduleRef.get<MonitorRunService>(MonitorRunService),
        'recheckOrdinarySettlement',
      )
      .mockImplementationOnce(async (tx) => {
        const written = await new RunsRepository(tx).findById(runId, fx.userId);
        uncommittedStatus = written?.status;
        throw new Error('ordinary handoff did not commit');
      });

    try {
      await expect(
        moduleRef.get<RunSettlement>(RunSettlement).finishRun({
          runId,
          userId: fx.userId,
          status: 'completed',
          attemptId,
          emptyMonitorTrigger: true,
        }),
      ).resolves.toMatchObject({ outcome: 'errored' });
      expect(recheck).toHaveBeenCalledOnce();
      expect(uncommittedStatus).toBe('completed');
      expect(await fx.run(runId)).toMatchObject({
        status: 'running_model',
        finishedAt: null,
      });
      expect(await fx.types(runId)).not.toContain('run.completed');
    } finally {
      recheck.mockRestore();
    }
  });

  it('leaves oversized monitor progress pending and dispatches the Owner request', async () => {
    const owner = await fx.seed('Please reply.');

    const { row, batchId } = await seedProgress(owner.chatId, owner.runId, {
      debit: true,
    });

    const preflight = setPreflightWindow(owner.modelId, 128);

    const excerpt = mockExcerpt().mockResolvedValue({
      text: 'unfit-excerpt ' + '𐍈'.repeat(990),
      reportedThrough: 7,
      omitted: true,
      unavailable: false,
    });

    try {
      // With the ordinary request alone, the model has room. The excerpt adds
      // enough tokens to overflow even though it fits the stream's text bound.
      const started = await fx.launch(
        owner,
        [answer('Answered without oversized progress.')],
        undefined,
        { compactionThresholdTokens: 128_000 },
      );

      expect(await fx.terminal(owner.runId)).toMatchObject({
        status: 'completed',
        error: null,
      });
      expect(preflight).toHaveBeenCalledOnce();
      expect(excerpt).toHaveBeenCalledOnce();
      expect(started.prompts()[0]?.join(' ')).toContain('Please reply.');
      expect(started.prompts().flat().join(' ')).not.toContain('unfit-excerpt');
      expect(await fx.itemState(batchId)).toMatchObject({
        state: 'pending',
        deliveredMessageId: null,
      });
      expect(
        await fx.db((tx) => new BashMonitorStore(tx).find(row)),
      ).toMatchObject({ stdoutReported: 0 });
    } finally {
      excerpt.mockRestore();
      preflight.mockRestore();
    }
  });

  it.each([2, null])(
    'keeps the tool step budget across a monitor boundary (cap: %s)',
    async (maxSteps) => {
      const owner = await seedSelected();
      const { chatId, runId } = owner;

      const config = fx.harness.moduleRef.get(InstanceConfigService).config
        .tools;

      const original = config.maxStepsPerRun;
      config.maxStepsPerRun = maxSteps;
      const excerpt = mockExcerpt();

      try {
        const started = await fx.launch(
          owner,
          [
            call('before-progress', 'read', { path: fx.directory }),
            call('after-progress', 'read', { path: fx.directory }),
            answer('Finished both tool steps.'),
          ],
          async (index) => {
            if (index === 0) await seedProgress(chatId, runId);
          },
          { compactionThresholdTokens: 128_000 },
        );

        expect((await fx.terminal(runId)).status).toBe('completed');
        const events = await fx.events(runId);
        expect(
          events.find(({ eventType }) => eventType === 'run.delivered')
            ?.payload,
        ).toMatchObject({
          cause: 'notice',
          stepBudgetUsed: 1,
        });
        expect(started.prompts()[1]?.join(' ')).toContain('sample!');
        expect(
          events.filter(({ eventType }) => eventType === 'tool.completed'),
        ).toHaveLength(2);
        expect(
          events.filter(
            ({ eventType }) => eventType === 'run.step_cap_reached',
          ),
        ).toHaveLength(maxSteps === null ? 0 : 1);
      } finally {
        config.maxStepsPerRun = original;
        excerpt.mockRestore();
      }
    },
  );

  it.each([
    { debit: false, compact: false, stop: false },
    { debit: true, compact: false, stop: false },
    { debit: true, compact: true, stop: false },
    { debit: false, compact: true, stop: false },
    { debit: false, compact: true, stop: true },
  ])(
    'uses the final-answer wake allowance (debited: $debit, compact: $compact, stopped: $stop)',
    async ({ debit, compact, stop }) => {
      const ownerRun = await seedSelected();
      const { chatId, runId } = ownerRun;
      const { moduleRef } = fx.harness;
      const excerpt = mockExcerpt();

      const summary = vi
        .spyOn(moduleRef.get(CompactionService), 'computeBoundarySummary')
        .mockImplementation(({ plan }) =>
          Promise.resolve({
            uptoSeq: plan.uptoSeq,
            summary: 'Compacted the final answer.',
            usage: {},
          }),
        );

      const wakes = () =>
        fx.db((tx) =>
          tx.select().from(monitorWakes).where(eq(monitorWakes.chatId, chatId)),
        );

      let before: Awaited<ReturnType<typeof wakes>> = [];

      try {
        const started = await fx.launch(
          ownerRun,
          [answer('Initial answer.'), answer('Saw progress.')],
          async (index) => {
            if (index !== 0) return;

            const { row } = await seedProgress(chatId, runId, { debit });
            before = await wakes();

            if (compact)
              await fx.storeItems(chatId, ['/compact'], 'steer', runId);

            if (stop) {
              excerpt.mockImplementationOnce(async () => {
                await moduleRef.get(MonitorService).stop(row, row.id);

                return {
                  text: 'withdrawn',
                  reportedThrough: 7,
                  omitted: false,
                  unavailable: false,
                };
              });
            }
          },
        );

        expect((await fx.terminal(runId)).status).toBe('completed');
        expect(started.prompts()).toHaveLength(debit || stop ? 1 : 2);
        expect(
          started
            .prompts()
            .flat()
            .join(' ')
            .includes('job://bash-1/stdout captured bytes [0, 7):'),
        ).toBe(!debit && !stop);
        expect(
          (await fx.items(chatId)).some(
            ({ producer }) => producer === 'monitor',
          ),
        ).toBe(debit);
        const after = await wakes();
        expect(after).toHaveLength(before.length + Number(!debit));
        expect(after).toEqual(expect.arrayContaining(before));
        expect(summary).toHaveBeenCalledTimes(Number(compact));

        if (compact) {
          expect(await fx.messages(chatId)).toEqual(
            expect.arrayContaining([
              expect.objectContaining({ role: 'checkpoint' }),
            ]),
          );
        }

        if (stop) {
          const delivery = (await fx.events(runId)).find(
            ({ eventType }) => eventType === 'run.delivered',
          );

          expect(delivery?.payload).toMatchObject({ monitorOnly: true });
        }
      } finally {
        excerpt.mockRestore();
        summary.mockRestore();
      }
    },
  );

  it.each([false, true])(
    'preflights full history before an idle monitor dispatch (withdrawn: %s)',
    async (withdrawn) => {
      const marker = 'older history to compact';
      const owner = await seedSelected(`${marker} ${'history '.repeat(2100)}`);
      await fx.launch(owner, [answer('Finished the original Turn.')]);
      expect((await fx.terminal(owner.runId)).status).toBe('completed');
      const { row, batchId } = await seedProgress(owner.chatId, owner.runId);
      const { moduleRef, models } = fx.harness;

      const preflight = setPreflightWindow(
        owner.noticeModel,
        -1000,
        async () => {
          if (withdrawn) {
            await moduleRef
              .get<MonitorService>(MonitorService)
              .stop(row, row.id);
          }
        },
      );

      const excerpt = mockExcerpt();
      const before = models.prompts.length;

      try {
        const monitor = await startIdleMonitor(row, owner.runId);
        expect((await fx.terminal(monitor.id)).status).toBe('completed');
        const history = await fx.messages(owner.chatId);

        const prompts = models.prompts
          .slice(before)
          .map((prompt) => JSON.stringify(prompt));

        if (withdrawn) {
          expect(prompts).toEqual([]);
          expect(excerpt).not.toHaveBeenCalled();
          expect(history.some(({ role }) => role === 'checkpoint')).toBe(false);
          expect(await fx.itemState(batchId)).toMatchObject({
            state: 'withdrawn',
          });
        } else {
          expect(history.some(({ role }) => role === 'checkpoint')).toBe(true);
          expect(prompts[0]).toContain(marker);
          expect(prompts[0]).not.toContain('sample!');
          expect(prompts.at(-1)).not.toContain(marker);
          expect(prompts.at(-1)).toContain('sample!');
          expect(await fx.itemState(batchId)).toMatchObject({
            state: 'delivered',
          });
        }
      } finally {
        excerpt.mockRestore();
        preflight.mockRestore();
      }
    },
  );

  it('compacts before the first target request when an empty monitor hands off to an Owner steer', async () => {
    const marker = 'older history to compact';
    const owner = await seedSelected(`${marker} ${'history '.repeat(2100)}`);
    await fx.launch(owner, [answer('Finished the original Turn.')]);
    expect((await fx.terminal(owner.runId)).status).toBe('completed');
    const { row, batchId } = await seedProgress(owner.chatId, owner.runId);
    const { moduleRef, models } = fx.harness;
    const text = 'Answer this steer after compaction.';
    const before = models.prompts.length;
    let itemId: string | undefined;

    const preflight = setPreflightWindow(owner.noticeModel, -1000, async () => {
      if (itemId) return;

      await moduleRef.get(MonitorService).stop(row, row.id);
      [itemId] = await fx.storeItems(owner.chatId, [text]);
    });

    try {
      const monitor = await startIdleMonitor(row, owner.runId);
      expect((await fx.terminal(monitor.id)).status).toBe('completed');
      expect(await fx.itemState(itemId ?? '')).toMatchObject({
        state: 'delivered',
        runId: monitor.id,
      });
      expect(await fx.itemState(batchId)).toMatchObject({ state: 'withdrawn' });

      const prompts = models.prompts
        .slice(before)
        .map((prompt) => JSON.stringify(prompt));

      expect(prompts).toHaveLength(2);
      expect(prompts[0]).toContain(marker);
      expect(prompts[1]).not.toContain(marker);
      expect(prompts[1]).toContain(text);
      expect(await fx.lines(owner.chatId)).toContain('assistant:Noted.');
    } finally {
      preflight.mockRestore();
    }
  });

  it('delivers pending progress after pre-dispatch compaction quota recovery', async () => {
    const owner = await seedSelected(
      `Older history ${'history '.repeat(2100)}`,
    );

    await fx.launch(owner, [answer('Finished the original Turn.')]);
    expect((await fx.terminal(owner.runId)).status).toBe('completed');
    const { row, batchId } = await seedProgress(owner.chatId, owner.runId);
    const { moduleRef, models } = fx.harness;
    const preflight = setPreflightWindow(owner.noticeModel, -1000);
    const excerpt = mockExcerpt();

    const summarize = vi
      .spyOn(moduleRef.get(CompactionService), 'summarizeCheckpoint')
      .mockRejectedValueOnce(
        new ProviderFailure('Summary quota exhausted.', {
          code: 'quota_exhausted',
          resetsAt: Date.now() + 120_000,
          statusCode: 429,
        }),
      );

    const promptCount = models.prompts.length;

    try {
      const monitor = await startIdleMonitor(row, owner.runId);

      const sleeping = await waitFor(
        async () => {
          const run = await fx.run(monitor.id);

          return run?.status === 'awaiting_quota' &&
            run.awaiting?.kind === 'quota'
            ? { generation: run.wakeGeneration, awaiting: run.awaiting }
            : undefined;
        },
        10_000,
        'monitor to park before dispatch',
      );

      expect(sleeping.awaiting.resumeAt).toBe('preDispatch');
      expect(await fx.types(monitor.id)).not.toContain('model.requested');
      expect(await fx.itemState(batchId)).toMatchObject({
        state: 'pending',
        parts: [],
      });
      expect(excerpt).not.toHaveBeenCalled();

      await fx.db(async (tx) => {
        await tx
          .update(runs)
          .set({
            awaiting: {
              ...sleeping.awaiting,
              wakeAt: new Date(0).toISOString(),
            },
          })
          .where(eq(runs.id, monitor.id));
        await moduleRef.get(RunWaitService).wakeInTransaction(tx, {
          runId: monitor.id,
          userId: fx.userId,
          generation: sleeping.generation,
          cause: 'timeout',
        });
      });

      expect((await fx.terminal(monitor.id)).status).toBe('completed');
      expect(summarize).toHaveBeenCalledTimes(2);
      expect(await fx.types(monitor.id)).toContain('run.quota_recovered');
      expect(
        JSON.stringify(models.prompts.slice(promptCount).at(-1)),
      ).toContain('sample!');
      expect(await fx.itemState(batchId)).toMatchObject({
        state: 'delivered',
        runId: monitor.id,
      });
    } finally {
      preflight.mockRestore();
      excerpt.mockRestore();
      summarize.mockRestore();
    }
  });

  it('uses the mode selected by the Owner’s latest /compact', async () => {
    const owner = await seedSelected();
    await fx.launch(owner, [answer('Finished the original Turn.')]);
    expect((await fx.terminal(owner.runId)).status).toBe('completed');
    const { moduleRef, tenantDb, dispatch } = fx.harness;

    const commands = new ChatCommandsService(
      tenantDb,
      { regenerate: vi.fn() },
      moduleRef.get<ModelsService>(ModelsService),
      moduleRef.get<InstanceConfigService>(InstanceConfigService),
      dispatch,
      moduleRef.get<RunWaitService>(RunWaitService),
    );

    const result = await commands.execute({
      chatId: owner.chatId,
      userId: fx.userId,
      command: { name: 'compact', argument: '' },
      rawText: '/compact',
      parts: [{ type: 'text' }],
      messageId: crypto.randomUUID(),
      permissionMode: 'read-only',
    });

    if (result?.type !== 'command' || result.command !== 'compact')
      throw new Error('Owner compaction did not start');
    expect(await fx.terminal(result.runId)).toMatchObject({
      kind: 'compaction',
      status: 'completed',
      permissionMode: 'read-only',
      messageId: null,
    });
    const { row } = await seedProgress(owner.chatId, owner.runId);
    const excerpt = mockExcerpt();

    try {
      const triggered = await startIdleMonitor(row, result.runId);
      expect(triggered.permissionMode).toBe('read-only');

      // A monitor-triggered Run is on a write chain of its own.
      const chatRuns = await fx.db((tx) =>
        new RunsRepository(tx).findByChatId(owner.chatId, fx.userId),
      );

      expect(
        new Set(chatRuns.map(({ writeChainId }) => writeChainId)).size,
      ).toBe(chatRuns.length);
      expect(chatRuns).toHaveLength(3);
      await fx.terminal(triggered.id);
    } finally {
      excerpt.mockRestore();
    }
  });

  it.each(['failed', 'cancelled'] as const)(
    'does not retry the idle wake with a %s latest Run',
    async (status) => {
      const owner = await seedSelected();
      const { row, batchId } = await seedProgress(owner.chatId, owner.runId);
      await fx.db((tx) =>
        new RunsRepository(tx).markFinished(owner.runId, fx.userId, status),
      );
      const { moduleRef } = fx.harness;

      const schedule = vi.spyOn(
        moduleRef.get<BashMonitorObserver>(BashMonitorObserver),
        'schedule',
      );

      try {
        await moduleRef.get<BashMonitorService>(BashMonitorService).handle({
          id: row.id,
          chatId: row.chatId,
          ownerUserId: row.ownerUserId,
          kind: 'deliver',
          due: row.eligibleAt?.getTime() ?? 0,
        });
        expect(
          schedule.mock.calls.some(([, monitor]) => monitor.id === row.id),
        ).toBe(false);
        expect(await fx.itemState(batchId)).toMatchObject({
          state: 'pending',
          deliveredMessageId: null,
        });
      } finally {
        schedule.mockRestore();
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
        const triggered = await startIdleMonitor(row, prior.id);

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
