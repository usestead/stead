import { eq } from 'drizzle-orm';

import { ChatsRepository } from '../../chats/chats-repository';
import { runs } from '../../db/schema';
import { MonitorRunService } from '../../runs/monitor-run.service';
import { MonitorService } from '../../runs/monitor.service';
import { RunEventsRepository } from '../../runs/runs-repository';
import { pullRequestNode } from '../../testing/github-pull-request-api';
import {
  answer,
  useSegmentsFixture,
} from '../../testing/run-segments.test-fixture';
import { waitFor } from '../../testing/support';
import { baselineCi } from './classify';
import { GithubPullRequestObserver } from './observer';
import {
  projectionSchema,
  toSnapshot,
  type PullRequestSnapshot,
} from './snapshot';
import { GithubMonitorStore, inSystemLane, writeObservation } from './store';

if (!process.env.TEST_DATABASE_URL)
  throw new Error(
    'Pull request delivery tests require the integration database',
  );

vi.setConfig({ testTimeout: 90_000 });

describe('pull request notices in the Run worker', () => {
  const fx = useSegmentsFixture('github-pull-request', {
    allowedTools: ['monitor', 'read'],
    runsConcurrency: 2,
  });

  const URL = 'https://github.com/usestead/stead/pull/7';

  function snapshot(reviewAt?: Date): PullRequestSnapshot {
    return {
      ...toSnapshot(projectionSchema.parse(pullRequestNode()), {
        now: new Date(Date.now() - 1_200_000),
      }),
      items:
        reviewAt === undefined
          ? []
          : [
              {
                id: 'r1',
                kind: 'review',
                author: 'octo-reviewer',
                url: `${URL}#r1`,
                at: reviewAt.toISOString(),
              },
            ],
    };
  }

  /** An idle Chat whose Owner Run completed, with a pull request monitor armed. */
  async function armIdle() {
    const owner = await fx.seed();
    const noticeModel = `${owner.modelId}-notices`;

    fx.harness.models.register(noticeModel, {
      kind: 'step-script',
      steps: [answer('Noted.')],
    });

    await fx.db(async (tx) => {
      await new ChatsRepository(tx).setModelSelection(owner.chatId, fx.userId, {
        selector: noticeModel,
        effort: null,
        revision: 1,
      });
      await new RunEventsRepository(tx).append(owner.runId, 'run.created', {
        chatId: owner.chatId,
        messageId: owner.userMessage.id,
      });
    });

    await fx.launch(owner, [answer('Watching.')]);
    expect((await fx.terminal(owner.runId)).status).toBe('completed');

    const credentialKey = `delivery-${crypto.randomUUID()}`;
    const nodeId = `PR_${crypto.randomUUID()}`;
    const start = snapshot();

    const observer = new GithubPullRequestObserver(
      fx.harness.tenantDb,
      fx.harness.queue,
      () => true,
    );

    const monitor = await fx.db(async (tx) => {
      const result = await new GithubMonitorStore(tx).arm({
        scope: { chatId: owner.chatId, ownerUserId: fx.userId },
        credentialKey,
        snapshot: start,
        nodeId,
        seconds: 600,
        ci: baselineCi(start),
      });

      if (result.state !== 'armed') throw new Error('arm failed');
      await observer.arrange(tx, result.monitor);

      return result.monitor;
    });

    await fx.harness.db.transaction((tx) =>
      inSystemLane(tx, () =>
        writeObservation(tx, {
          credentialKey,
          prNodeId: nodeId,
          url: URL,
          snapshot: snapshot(new Date(Date.now() + 1000)),
          observedAt: new Date(),
          nextPollAt: new Date(Date.now() + 60_000),
        }),
      ),
    );

    return { owner, monitor };
  }

  const hostRuns = (chatId: string, ownerRunId: string) =>
    fx.db(async (tx) =>
      (await tx.select().from(runs).where(eq(runs.chatId, chatId))).filter(
        ({ id }) => id !== ownerRunId,
      ),
    );

  it('wakes an idle Chat with the review notice from the worker it registered with', async () => {
    const { owner, monitor } = await armIdle();

    const [hostRun] = await waitFor(
      async () => {
        const found = await hostRuns(owner.chatId, owner.runId);

        return found.length > 0 ? found : undefined;
      },
      60_000,
      'the monitor Run to start',
    );

    await fx.terminal(hostRun.id);

    const prompt = fx.harness.models.prompts
      .map((entry) => JSON.stringify(entry))
      .find((text) => text.includes('GitHub pull request'));

    expect(prompt).toContain('New review by octo-reviewer');
    expect(
      await fx.db((tx) => new GithubMonitorStore(tx).byIds([monitor.id])),
    ).toMatchObject([{ batchId: null, pending: [] }]);
    expect(prompt).not.toContain('review text');
  });

  it('publishes no notice for a monitor that ends between prepare and commit', async () => {
    const monitors = fx.harness.moduleRef.get(MonitorRunService);
    const prepare = vi.spyOn(monitors, 'prepare');
    const { owner, monitor } = await armIdle();

    prepare.mockImplementationOnce(async (trigger) => {
      prepare.mockRestore();
      const prepared = await monitors.prepare(trigger);

      await fx.harness.moduleRef
        .get(MonitorService)
        .stop({ chatId: owner.chatId, ownerUserId: fx.userId }, monitor.id);

      return prepared;
    });

    try {
      const [hostRun] = await waitFor(
        async () => {
          const found = await hostRuns(owner.chatId, owner.runId);

          return found.length > 0 ? found : undefined;
        },
        60_000,
        'the monitor Run to start',
      );

      await fx.terminal(hostRun.id);
    } finally {
      prepare.mockRestore();
    }

    const texts = (await fx.messages(owner.chatId)).map((message) =>
      JSON.stringify(message.parts),
    );

    expect(texts.join('\n')).not.toContain('GitHub pull request');
  });
});
