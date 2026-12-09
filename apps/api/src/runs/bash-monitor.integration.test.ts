import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { MachineConnector } from '../machines/machine-connector.service';
import { BashMonitorObserver } from '../jobs/bash-monitor-observer.service';
import { BashMonitorRunService } from './bash-monitor-run.service';
import { RunsRepository } from './runs-repository';
import { ChatsRepository } from '../chats/chats-repository';
import { BashMonitorStore } from '../jobs/bash-monitor-store';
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

  it('drops the first disclosure if access changes while an excerpt is being read', async () => {
    const ownerRun = await seedSelected();

    const observer =
      fx.harness.moduleRef.get<BashMonitorObserver>(BashMonitorObserver);

    const reads = observer.readExcerpt;
    const allows = observer.allowsSource;
    let denied = false;

    const gate = vi
      .spyOn(observer, 'allowsSource')
      .mockImplementation(
        (job) => (job.chatId !== ownerRun.chatId || !denied) && allows(job),
      );

    const sample = vi
      .spyOn(observer, 'readExcerpt')
      .mockImplementation(async (job, range) => {
        const output = await reads(job, range);

        if (job.chatId === ownerRun.chatId) denied = true;

        return output;
      });

    const release = join(fx.directory, 'release-revoked');

    try {
      const started = await fx.launch(ownerRun, [
        call('watched-revocation', 'bash', {
          cwd: fx.directory,
          command:
            "printf 'opaque progress marker\\n'; until test -f release-revoked; do sleep 0.1; done",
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

      expect(denied).toBe(true);
      const scope = { chatId: started.chatId, ownerUserId: fx.userId };

      const watchers = await fx.harness.moduleRef
        .get<BashMonitorRunService>(BashMonitorRunService)
        .inspect(scope);

      expect(watchers).toHaveLength(1);
      expect(watchers[0]?.state).toBe('denied');
      expect(Object.keys(watchers[0] ?? {}).sort()).toEqual(['id', 'state']);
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
              prompt[0] === `system:Harness prompt for ${ownerRun.noticeModel}`,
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
  });
});
