import { and, eq } from 'drizzle-orm';

import { ChatsRepository } from '../../chats/chats-repository';
import { chatDeliveries, runs } from '../../db/schema';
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
  const URL = 'https://github.com/usestead/stead/pull/7';
  const DENIED_URL = 'https://github.com/usestead/stead/pull/8';

  const fx = useSegmentsFixture('github-pull-request', {
    allowedTools: ['monitor', 'read'],
    runsConcurrency: 2,
    toolPermissions: {
      read: { allow: true, reject: [{ field: 'path', literal: DENIED_URL }] },
    },
  });

  function snapshot(
    options: { url?: string; reviewAt?: Date; state?: 'OPEN' | 'MERGED' } = {},
  ): PullRequestSnapshot {
    const url = options.url ?? URL;

    return {
      ...toSnapshot(
        projectionSchema.parse(pullRequestNode({ url, state: options.state })),
        { now: new Date(Date.now() - 1_200_000) },
      ),
      items:
        options.reviewAt === undefined
          ? []
          : [
              {
                id: 'r1',
                kind: 'review',
                author: 'octo-reviewer',
                url: `${url}#r1`,
                at: options.reviewAt.toISOString(),
              },
            ],
    };
  }

  /**
   * An idle Chat whose Owner Run completed, with a pull request monitor armed
   * directly, as if `read` admitted the URL when the monitor started.
   */
  async function armIdle(
    options: {
      url?: string;
      next?: PullRequestSnapshot;
      arrange?: boolean;
    } = {},
  ) {
    const owner = await fx.seed();
    const noticeModel = `${owner.modelId}-notices`;
    const url = options.url ?? URL;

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
    const start = snapshot({ url });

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
        readAt: new Date(),
        ci: baselineCi(start),
      });

      if (result.state !== 'armed') throw new Error('arm failed');

      if (options.arrange !== false) await observer.arrange(tx, result.monitor);

      return result.monitor;
    });

    await fx.harness.db.transaction((tx) =>
      inSystemLane(tx, () =>
        writeObservation(tx, {
          credentialKey,
          prNodeId: nodeId,
          url,
          snapshot:
            options.next ??
            snapshot({ url, reviewAt: new Date(Date.now() + 1000) }),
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

  async function settledHostRun(chatId: string, ownerRunId: string) {
    const [hostRun] = await waitFor(
      async () => {
        const found = await hostRuns(chatId, ownerRunId);

        return found.length > 0 ? found : undefined;
      },
      60_000,
      'the monitor Run to start',
    );

    return fx.terminal(hostRun.id);
  }

  const noticePrompt = () =>
    fx.harness.models.prompts
      .map((entry) => JSON.stringify(entry))
      .findLast((text) => text.includes('GitHub pull request'));

  const chatText = async (chatId: string) =>
    (await fx.messages(chatId))
      .map((message) => JSON.stringify(message.parts))
      .join('\n');

  const load = (id: string) =>
    fx.db((tx) => new GithubMonitorStore(tx).byIds([id]));

  it('wakes an idle Chat with the review notice from the worker it registered with', async () => {
    const { owner, monitor } = await armIdle();

    await settledHostRun(owner.chatId, owner.runId);

    const prompt = noticePrompt();

    expect(prompt).toContain('New review by octo-reviewer');
    expect(prompt).not.toContain('review text');
    expect(await chatText(owner.chatId)).toContain('GitHub pull request');
    expect(await load(monitor.id)).toMatchObject([
      { batchId: null, pending: [] },
    ]);
  });

  it('delivers a merge notice from a settled monitor', async () => {
    const { owner, monitor } = await armIdle({
      next: snapshot({ state: 'MERGED' }),
    });

    await settledHostRun(owner.chatId, owner.runId);

    expect(noticePrompt()).toContain('was merged');
    expect(await load(monitor.id)).toMatchObject([
      { state: 'settled', batchId: null },
    ]);
  });

  it('publishes no notice for a monitor that ends between prepare and commit', async () => {
    const monitors = fx.harness.moduleRef.get(MonitorRunService);
    const prepare = vi.spyOn(monitors, 'prepare');
    const { owner, monitor } = await armIdle();
    let stopped = false;

    prepare.mockImplementationOnce(async (trigger) => {
      prepare.mockRestore();
      const prepared = await monitors.prepare(trigger);

      await fx.harness.moduleRef
        .get(MonitorService)
        .stop({ chatId: owner.chatId, ownerUserId: fx.userId }, monitor.id);
      stopped = true;

      return prepared;
    });

    try {
      await settledHostRun(owner.chatId, owner.runId);
    } finally {
      prepare.mockRestore();
    }

    expect(stopped).toBe(true);
    expect(await chatText(owner.chatId)).not.toContain('GitHub pull request');
  });

  it('stops a monitor whose URL a read rule rejects when it observes', async () => {
    // A quiet snapshot opens no batch, so only the observe job can stop it.
    const { owner, monitor } = await armIdle({
      url: DENIED_URL,
      next: snapshot({ url: DENIED_URL }),
    });

    await waitFor(
      async () => {
        const [row] = await load(monitor.id);

        return row?.state === 'denied' ? row : undefined;
      },
      60_000,
      'the monitor to stop as denied',
    );

    expect(await hostRuns(owner.chatId, owner.runId)).toEqual([]);
    expect(await chatText(owner.chatId)).not.toContain('GitHub pull request');
  });

  it('withholds a pending batch whose URL a read rule now rejects', async () => {
    const { owner, monitor } = await armIdle({
      url: DENIED_URL,
      arrange: false,
    });

    const scope = { chatId: owner.chatId, ownerUserId: fx.userId };
    const past = new Date(Date.now() - 10_000);

    await fx.db((tx) =>
      new GithubMonitorStore(tx).record(monitor, {
        common: {},
        detail: { pending: [{ kind: 'conflict' }] },
        wakes: true,
        now: past,
      }),
    );

    await fx.harness.moduleRef
      .get(MonitorRunService)
      .tryIdle(scope, { monitorId: monitor.id, due: Date.now() });

    expect(await load(monitor.id)).toMatchObject([{ state: 'denied' }]);
    expect(await hostRuns(owner.chatId, owner.runId)).toEqual([]);
    expect(
      await fx.db((tx) =>
        tx
          .select()
          .from(chatDeliveries)
          .where(
            and(
              eq(chatDeliveries.chatId, owner.chatId),
              eq(chatDeliveries.state, 'pending'),
            ),
          ),
      ),
    ).toEqual([]);
  });
});
