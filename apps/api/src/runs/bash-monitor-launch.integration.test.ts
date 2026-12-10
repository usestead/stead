import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { create } from '@bufbuild/protobuf';
import {
  CreateJobFailureReason,
  CreateJobResponseSchema,
  JobState,
  type JobService,
} from '@workspace/machine-protocol';
import { type Client } from '@connectrpc/connect';
import { eq } from 'drizzle-orm';

import { ChatsRepository } from '../chats/chats-repository';
import { chats, runs } from '../db/schema';
import {
  insertBashMonitors,
  updateBashMonitors,
} from '../testing/bash-monitor-rows';
import { InstanceConfigService } from '../instance-config/instance-config.service';
import { BashJobRegistry } from '../jobs/bash-job-registry';
import { BashMonitorObserver } from '../jobs/bash-monitor-observer.service';
import { startBashJob } from '../jobs/bash-registry/bash-job-registry-start';
import { BashMonitorStore } from '../jobs/bash-registry/bash-monitor-store';
import { ChatJobsRepository } from '../jobs/chat-jobs.repository';
import { MachineConnector } from '../machines/machine-connector.service';
import { newChatJob } from '../testing/chat-job-rows';
import {
  answer,
  call,
  useSegmentsFixture,
} from '../testing/run-segments.test-fixture';
import { waitFor } from '../testing/support';
import { RunEventsRepository, RunsRepository } from './runs-repository';

if (!process.env.TEST_DATABASE_URL)
  throw new Error('Watched launch tests require the integration database');

vi.setConfig({ testTimeout: 90_000 });

const machine = 'watched-launch-host';

describe('watched Bash launch', () => {
  const fx = useSegmentsFixture('watched-launch', {
    localMachine: machine,
    allowedTools: ['bash', 'monitor', 'read'],
    runsConcurrency: 2,
    toolPermissions: {
      read: {
        allow: true,
        reject: [{ field: 'path', literal: 'job://bash-9/stderr' }],
      },
    },
  });

  beforeAll(() => {
    const { config } = fx.harness.moduleRef.get(InstanceConfigService);
    config.tools.permissionModes = ['default', 'read-only', 'bypass'];
  });

  async function interceptCreate(
    intercept: (
      client: Client<typeof JobService>,
    ) => Client<typeof JobService>['createJob'],
  ) {
    const connector = fx.harness.moduleRef.get(MachineConnector);
    const session = await connector.jobsClient(machine);
    const createJob = vi.fn(intercept(session.client));

    const spy = vi.spyOn(connector, 'jobsClient').mockResolvedValue({
      ...session,
      client: { ...session.client, createJob },
    });

    return { createJob, spy };
  }

  function state(chatId: string) {
    const scope = { chatId, ownerUserId: fx.userId };

    return fx.db(async (tx) => ({
      rows: await new ChatJobsRepository(tx).listByChat(chatId, fx.userId),
      watches: await new BashMonitorStore(tx).list(scope),
    }));
  }

  it.each(['denied', 'full'] as const)(
    'does not send CreateJob when the requested watch is %s',
    async (reason) => {
      const { chatId, runId, ...owner } = await fx.seed();
      const ownerUserId = fx.userId;

      const { spy, createJob } = await interceptCreate(
        () => () =>
          Promise.reject(
            new Error('CreateJob is not allowed in this scenario'),
          ),
      );

      try {
        await fx.db(async (tx) => {
          if (reason === 'denied') {
            await tx
              .update(runs)
              .set({ permissionMode: 'bypass' })
              .where(eq(runs.id, runId));
            await tx
              .update(chats)
              .set({ artifactSeq: 8 })
              .where(eq(chats.id, chatId));

            return;
          }

          for (let seq = 101; seq <= 108; seq += 1) {
            const job = await new ChatJobsRepository(tx).insert(
              newChatJob({ chatId, ownerUserId, seq, runId }),
            );

            await insertBashMonitors(tx, {
              chatId,
              ownerUserId,
              jobId: job.id,
              state: 'starting',
              expiresAt: new Date(Date.now() + 120_000),
            });
          }
        });

        await fx.launch({ chatId, runId, ...owner }, [
          call('refused-launch', 'bash', {
            command: 'printf never',
            cwd: fx.directory,
            async: true,
            monitor: true,
          }),
          answer('Understood.'),
        ]);
        expect((await fx.terminal(runId)).status).toBe('completed');
        expect(createJob).not.toHaveBeenCalled();
        expect(
          (await fx.events(runId)).find(
            ({ eventType }) => eventType === 'tool.completed',
          )?.payload,
        ).toMatchObject({
          output: {
            status: 'error',
            type:
              reason === 'denied'
                ? 'permission_denied'
                : 'executor_unavailable',
            message:
              reason === 'denied'
                ? 'The watch or its source is not permitted.'
                : 'A monitor cannot be reserved for this job.',
          },
        });

        const { rows, watches } = await state(chatId);
        expect(rows).toHaveLength(reason === 'denied' ? 0 : 8);
        expect(watches).toHaveLength(rows.length);
      } finally {
        spy.mockRestore();
      }
    },
  );

  it('does not send CreateJob when cancellation lands during reservation', async () => {
    const { chatId, runId } = await fx.seed();
    const { moduleRef, tenantDb } = fx.harness;
    const observer = moduleRef.get(BashMonitorObserver);
    const connector = moduleRef.get(MachineConnector);

    const { attemptId, sequence } = await fx.db(async (tx) => {
      const attempt = await new RunsRepository(tx).markStarted(
        runId,
        fx.userId,
      );

      if (!attempt?.activeAttemptId)
        throw new Error('Expected an active Run attempt');
      const attemptId = attempt.activeAttemptId;

      const { sequence } = await new RunEventsRepository(tx).append(
        runId,
        'run.started',
        { attemptId },
      );

      return { attemptId, sequence };
    });

    const abort = new AbortController();

    const { spy, createJob } = await interceptCreate(
      () => () => Promise.reject(new Error('Unexpected CreateJob')),
    );

    const reservation = vi
      .spyOn(observer, 'arrange')
      .mockImplementationOnce(async (tx, row) => {
        await BashMonitorObserver.prototype.arrange.call(observer, tx, row);
        abort.abort();
      });

    try {
      const result = await startBashJob({
        tenantDb,
        connector,
        config: moduleRef.get(InstanceConfigService),
        context: {
          ...observer.context({ chatId, ownerUserId: fx.userId }),
          runId,
          attemptId,
          nativeDeliverySequence: sequence,
          toolCallId: 'cancel-before-launch',
          abortSignal: abort.signal,
          jobSettings: { selector: 'not-used', permissionMode: 'default' },
        },
        machine: { local: true, name: machine, path: fx.directory },
        input: { command: 'printf never', async: true, monitor: true },
        observer,
        settleLost: vi.fn(),
      });

      expect(reservation).toHaveBeenCalledOnce();
      expect(createJob).not.toHaveBeenCalled();
      expect(result).toMatchObject({
        kind: 'failed',
        result: { status: 'error', type: 'cancelled' },
      });
      expect(await state(chatId)).toEqual({ rows: [], watches: [] });
    } finally {
      reservation.mockRestore();
      spy.mockRestore();
    }
  });

  it('releases the watch and binding on a proven start refusal', async () => {
    const owner = await fx.seed();

    const { spy, createJob } = await interceptCreate(
      () => () =>
        Promise.resolve(
          create(CreateJobResponseSchema, {
            result: {
              case: 'failure',
              value: {
                reason: CreateJobFailureReason.UNAVAILABLE,
                message: 'start refused',
              },
            },
          }),
        ),
    );

    try {
      await fx.launch(owner, [
        call('known-refusal', 'bash', {
          command: 'printf never',
          cwd: fx.directory,
          async: true,
          monitor: true,
        }),
        answer('Understood.'),
      ]);
      expect((await fx.terminal(owner.runId)).status).toBe('completed');
      expect(createJob).toHaveBeenCalledOnce();
      expect(await state(owner.chatId)).toEqual({ rows: [], watches: [] });
      expect(await fx.items(owner.chatId)).toEqual([]);
    } finally {
      spy.mockRestore();
    }
  });

  it('reconciles the same daemon job and zero baseline after losing its acknowledgement', async () => {
    const owner = await fx.seed();
    const release = 'release-lost-ack';
    let originalWatch: string | undefined;

    const { spy, createJob } = await interceptCreate(
      (client) => async (request, options) => {
        originalWatch = (await state(owner.chatId)).watches[0]?.id;
        await client.createJob(request, options);
        throw new Error('acknowledgement lost after launch');
      },
    );

    try {
      await fx.launch(owner, [
        call('lost-ack', 'bash', {
          command: `until test -f ${release}; do sleep 0.1; done`,
          cwd: fx.directory,
          async: true,
          monitor: true,
        }),
        answer('Understood.'),
      ]);
      await fx.terminal(owner.runId);
      fx.harness.models.register(owner.modelId, {
        kind: 'complete',
        text: 'Settled.',
      });

      const restored = await waitFor(
        async () => {
          const found = await state(owner.chatId);

          return found.watches[0]?.state === 'active' ? found : undefined;
        },
        30_000,
        'the original reservation to confirm',
      );

      expect(originalWatch).toBeDefined();
      expect(restored.watches).toMatchObject([
        { id: originalWatch, stdoutBaseline: 0, stderrBaseline: 0 },
      ]);
      expect(restored.rows).toMatchObject([
        { daemonJobId: createJob.mock.calls[0]?.[0].jobId, state: 'running' },
      ]);
    } finally {
      spy.mockRestore();
      await writeFile(join(fx.directory, release), '');
    }

    await waitFor(
      async () => {
        const found = await state(owner.chatId);

        return found.rows[0]?.state === 'succeeded' ? found : undefined;
      },
      20_000,
      'ordinary settlement after the lost acknowledgement',
    );
    expect(createJob).toHaveBeenCalledOnce();
  });

  it('recovers overdue progress at the existing Machine job probe', async () => {
    const owner = await fx.seed();
    const release = join(fx.directory, 'release-recovery');
    const registry = fx.harness.moduleRef.get(BashJobRegistry);
    await fx.db(async (tx) => {
      await new ChatsRepository(tx).setModelSelection(owner.chatId, fx.userId, {
        selector: owner.modelId,
        effort: null,
        revision: 1,
      });
      await new RunEventsRepository(tx).append(owner.runId, 'run.created', {
        chatId: owner.chatId,
        messageId: owner.userMessage.id,
      });
    });

    try {
      const started = await fx.launch(owner, [
        call('launch', 'bash', {
          command:
            "printf 'recovered watch\\n'; until test -f release-recovery; do sleep 0.1; done",
          cwd: fx.directory,
          async: true,
        }),
        answer('Launched.'),
      ]);

      expect((await fx.terminal(owner.runId)).status).toBe('completed');
      fx.harness.models.register(owner.modelId, {
        kind: 'complete',
        text: 'Noted.',
      });

      const {
        rows: [job],
      } = await state(owner.chatId);

      // Same durable state as a failed observation whose queue job is gone.
      const orphan = await fx.db(async (tx) => {
        const store = new BashMonitorStore(tx);
        const armed = await store.reserve(job);

        if (armed.state !== 'armed') throw new Error(armed.state);
        const active = await store.confirmLaunch(job, armed.monitor.id);

        if (!active) throw new Error('Expected an active monitor');
        await updateBashMonitors(
          tx,
          { id: active.id },
          {
            observeAt: new Date(Date.now() - 60_000),
            stdoutObserved: 4,
            stdoutReported: 4,
          },
        );

        return active;
      });

      expect((await state(owner.chatId)).watches).toMatchObject([
        { id: orphan.id, stdoutReported: 4 },
      ]);
      await registry.recheckJobs();
      await waitFor(
        () =>
          Promise.resolve(
            started
              .prompts()
              .flat()
              .find(
                (text) =>
                  text.includes('captured bytes [4, 16)') &&
                  text.includes('vered watch'),
              ),
          ),
        20_000,
        'the probe to restore progress from the saved cursor',
      );
      expect((await state(owner.chatId)).watches).toMatchObject([
        {
          id: orphan.id,
          expiresAt: orphan.expiresAt,
          stdoutBaseline: 0,
          stdoutReported: 16,
        },
      ]);
    } finally {
      await writeFile(release, '');
    }

    await waitFor(
      async () => {
        const {
          rows: [job],
        } = await state(owner.chatId);

        return job?.state === 'succeeded' ? job : undefined;
      },
      20_000,
      'ordinary settlement of the recovered job',
    );
  });

  it('returns the job and reservation when acknowledged launch confirmation rolls back', async () => {
    const owner = await fx.seed();
    const registry = fx.harness.moduleRef.get<BashJobRegistry>(BashJobRegistry);

    const reconcile = vi
      .spyOn(BashMonitorStore.prototype, 'reconcilableForJob')
      .mockResolvedValue(undefined);

    let activatedId: string | undefined;

    const confirm = vi
      .spyOn(BashMonitorStore.prototype, 'confirmLaunch')
      .mockImplementationOnce(async function (this: BashMonitorStore, job, id) {
        confirm.mockRestore();
        const activated = await this.confirmLaunch(job, id);
        activatedId = activated?.id;
        throw new Error('test rolls back acknowledged activation');
      });

    const release = join(fx.directory, 'release-confirmation');
    let binding: Awaited<ReturnType<typeof interceptCreate>> | undefined;

    try {
      binding = await interceptCreate(
        (client) => (request, options) => client.createJob(request, options),
      );
      await fx.launch(owner, [
        call('watch', 'bash', {
          command: 'until test -f release-confirmation; do sleep 0.1; done',
          cwd: fx.directory,
          async: true,
          monitor: true,
        }),
        answer('Launched.'),
      ]);
      expect((await fx.terminal(owner.runId)).status).toBe('completed');
      const { watches } = await state(owner.chatId);
      expect(binding.createJob).toHaveBeenCalledOnce();
      expect(
        (await fx.events(owner.runId)).find(
          ({ eventType }) => eventType === 'tool.completed',
        )?.payload,
      ).toMatchObject({
        output: {
          status: 'success',
          backgrounded: true,
          job: 'job://bash-1',
          monitor: { id: watches[0]?.id, state: 'starting' },
        },
      });
      expect(watches).toHaveLength(1);
      expect(watches[0]).toMatchObject({ id: activatedId, state: 'starting' });
      reconcile.mockRestore();
      await registry.recheckJobs();
      expect((await state(owner.chatId)).watches).toMatchObject([
        { id: watches[0].id, state: 'active', stdoutBaseline: 0 },
      ]);
    } finally {
      reconcile.mockRestore();
      confirm.mockRestore();
      binding?.spy.mockRestore();
      // Ordinary settlement starts a fresh Run. Do not replay the launch script.
      fx.harness.models.register(owner.modelId, {
        kind: 'complete',
        text: 'Settled after confirmation.',
      });
      await writeFile(release, '');
    }

    await waitFor(
      async () => {
        const lines = await fx.lines(owner.chatId);

        return lines.includes('assistant:Settled after confirmation.')
          ? true
          : undefined;
      },
      20_000,
      'ordinary settlement after the confirmation rollback',
    );
    expect(await state(owner.chatId)).toMatchObject({
      rows: [{ state: 'succeeded' }],
      watches: [{ state: 'settled', batchId: null }],
    });
  });

  it('reports settlement seen after a running launch acknowledgement', async () => {
    const owner = await fx.seed();
    const release = join(fx.directory, 'release-after-ack');

    const reconcile = vi
      .spyOn(BashMonitorStore.prototype, 'reconcilableForJob')
      .mockResolvedValue(undefined);

    const confirm = vi
      .spyOn(BashMonitorStore.prototype, 'confirmLaunch')
      .mockImplementationOnce(async function (this: BashMonitorStore, job, id) {
        confirm.mockRestore();
        await writeFile(release, '');
        await waitFor(
          async () => {
            const { watches } = await state(owner.chatId);

            return watches.some(
              (watch) => watch.id === id && watch.state === 'settled',
            )
              ? true
              : undefined;
          },
          10_000,
          'settlement during confirmation',
        );

        return this.confirmLaunch(job, id);
      });

    try {
      await fx.launch(owner, [
        call('watch', 'bash', {
          command: 'until test -f release-after-ack; do sleep 0.1; done',
          cwd: fx.directory,
          async: true,
          monitor: true,
        }),
        answer('Done.'),
      ]);
      expect((await fx.terminal(owner.runId)).status).toBe('completed');
      expect(
        (await fx.events(owner.runId)).find(
          ({ eventType }) => eventType === 'tool.completed',
        )?.payload,
      ).toMatchObject({
        output: {
          job: 'job://bash-1',
          settled: true,
          monitor: { state: 'settled' },
        },
      });
      expect(await state(owner.chatId)).toMatchObject({
        rows: [{ state: 'succeeded' }],
        watches: [{ state: 'settled', batchId: null }],
      });
    } finally {
      reconcile.mockRestore();
      confirm.mockRestore();
      await writeFile(release, '');
    }
  });

  it('settles a fast exit without authoring monitor progress', async () => {
    const owner = await fx.seed();

    const { spy, createJob } = await interceptCreate(
      () => (input) =>
        Promise.resolve(
          create(CreateJobResponseSchema, {
            result: {
              case: 'job',
              value: {
                id: input.jobId,
                owner: input.owner,
                state: JobState.SUCCEEDED,
                exitCode: 0,
              },
            },
          }),
        ),
    );

    try {
      const started = await fx.launch(owner, [
        call('fast-launch', 'bash', {
          command: 'true',
          cwd: fx.directory,
          async: true,
          monitor: true,
        }),
        answer('Done.'),
      ]);

      await fx.terminal(owner.runId);
      expect(await state(owner.chatId)).toMatchObject({
        rows: [{ state: 'succeeded' }],
        watches: [{ state: 'settled', observeAt: null, batchId: null }],
      });
      expect(createJob).toHaveBeenCalledOnce();
      expect(
        started
          .prompts()
          .flat()
          .some(
            (text) =>
              text.includes('producer="job"') && text.includes('job://bash-1'),
          ),
      ).toBe(true);
      expect(
        started
          .prompts()
          .flat()
          .some((text) => text.includes('producer="monitor"')),
      ).toBe(false);
    } finally {
      spy.mockRestore();
    }
  });
});
