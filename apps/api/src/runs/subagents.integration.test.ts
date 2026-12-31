/**
 * `task` creates a subagent (subagents): what one call leaves, its authority,
 * its bounds, where the new Chat is hidden, and the way its result comes back.
 * The first suite calls the tool with the context of a claimed Run. The second
 * runs both Chats through the worker with the scripted model.
 *
 * Needs TEST_DATABASE_URL; run by `test:integration`.
 */

import { randomUUID } from 'node:crypto';

import { asc, eq, sql } from 'drizzle-orm';

import { ChatReadRepository } from '../chats/chat-read-repository';
import { ChatsRepository, MessagesRepository } from '../chats/chats-repository';
import { ChatsService } from '../chats/management/chats.service';
import { literalChats } from '../chats/search-adapter/chat-search-adapter-producers';
import { chatDeliveries, chats, runs, type Chat, type Run } from '../db/schema';
import { type PermissionMode } from '../db/schema/permission-mode';
import { InstanceConfigService } from '../instance-config/instance-config.service';
import { SearchIndexService } from '../search/search-index.service';
import { noopQueryEmbedder } from '../testing/chat-search-query-embedder.stub';
import { useChatMessageRunsFixture } from '../testing/chat-message-runs.test-fixture';
import { answer, call } from '../testing/run-segments.test-fixture';
import { noopEmbedDispatch } from '../testing/search-embed-dispatch.stub';
import { noopReindexDispatch } from '../testing/search-reindex-dispatch.stub';
import { createUser, dispatchRun } from '../testing/worker-harness';
import { taskTool } from '../tools/task';
import { type ToolContext, type ToolResult } from '../tools/types';
import { SubagentSpawner } from './chat-messages/subagent-spawner.service';
import { taskRefusal } from './chat-messages/task-refusal';
import { RunEventsRepository, RunsRepository } from './runs-repository';

if (!process.env['TEST_DATABASE_URL']) {
  throw new Error(
    'subagents.integration.test.ts requires TEST_DATABASE_URL; run it with `pnpm --filter api test:integration`.',
  );
}

vi.setConfig({ testTimeout: 90_000 });

type Fixture = ReturnType<typeof useChatMessageRunsFixture>;

const TASK = { title: 'Check hosts', prompt: 'List each host that is down.' };

const subagentsOf = (t: Fixture, chatId: string) =>
  t.fx.db((tx) =>
    tx
      .select()
      .from(chats)
      .where(eq(chats.spawnedByChatId, chatId))
      .orderBy(asc(chats.createdAt)),
  );

const receivedIn = (t: Fixture, chatId: string) =>
  t.fx.db((tx) =>
    tx
      .select()
      .from(chatDeliveries)
      .where(eq(chatDeliveries.chatId, chatId))
      .orderBy(asc(chatDeliveries.position)),
  );

function only<T>(items: ReadonlyArray<T>): T {
  const [item, ...others] = items;

  if (item === undefined || others.length > 0)
    throw new Error(`Expected one item, got ${items.length}.`);

  return item;
}

describe('a task call', () => {
  const t = useChatMessageRunsFixture('subagents');
  const config = () => t.service(InstanceConfigService).config;

  afterEach(() => {
    config().runs.maxLiveSubagents = 8;
    config().runs.maxWritesPerChain = 100;
    config().defaults.subagentSelector = null;
    config().tools.permissionModes = ['default', 'read-only', 'bypass'];
  });

  const callTask = (
    context: ToolContext,
    toolCallId: string = randomUUID(),
  ): Promise<ToolResult> =>
    Promise.resolve(
      taskTool.execute(
        {
          ...context,
          toolCallId,
          spawnSubagent: t.service(SubagentSpawner).spawn,
        },
        TASK,
      ),
    );

  async function source(permissionMode: PermissionMode = 'default') {
    const run = await t.sourceRun(permissionMode);

    return { run, context: await t.claim(run) };
  }

  async function spawned(permissionMode?: PermissionMode) {
    const { run, context } = await source(permissionMode);
    const result = await callTask(context);
    const chat = only(await subagentsOf(t, run.chatId));

    return { run, context, result, chat, first: await t.latestRun(chat.id) };
  }

  /** The result of a call that must leave no subagent, charge, or attempt. */
  async function refused(run: Run, context: ToolContext) {
    const state = async () => ({
      subagents: await subagentsOf(t, run.chatId),
      count: await t.chainCount((await t.requireRun(run.id)).writeChainId),
      native: (await t.fx.events(run.id)).filter(({ eventType }) =>
        eventType.startsWith('native.'),
      ),
    });

    const before = await state();
    const result = await callTask(context);
    expect(await state()).toEqual(before);

    return result;
  }

  it('creates a Chat with a spawn record and starts its first Run', async () => {
    const { run, context } = await source();
    const result = await callTask(context, 'call-1');
    const chat = only(await subagentsOf(t, run.chatId));
    const first = await t.latestRun(chat.id);

    expect(result).toEqual({
      status: 'success',
      operation: 'task',
      path: `chat://${chat.id}`,
      title: TASK.title,
    });
    expect(chat).toMatchObject({
      ownerUserId: run.userId,
      title: TASK.title,
      visibility: 'private',
      spawnedByRunId: run.id,
      spawnedByToolCallId: 'call-1',
      spawnPermissionMode: 'default',
    });
    expect(first).toMatchObject({
      origin: 'agent',
      status: 'queued',
      permissionMode: 'default',
      writeChainId: run.writeChainId,
    });
    expect(only(await receivedIn(t, chat.id))).toMatchObject({
      messageKind: 'written',
      messageBody: TASK.prompt,
      senderRef: run.chatId,
      sourceRunId: run.id,
      runId: first.id,
      state: 'delivered',
    });
    expect(await t.chainCount(run.writeChainId)).toBe(1);
  });

  it('starts in the Project, the Workspace, and the selection of its creator', async () => {
    const run = await t.sourceRun();
    await t.fx.db((tx) =>
      tx
        .update(chats)
        .set({
          workspaceRoot: '/srv/app',
          workspaceExecutorId: 'host',
          workspacePin: 'workspace-write',
          workspaceGeneration: 3,
        })
        .where(eq(chats.id, run.chatId)),
    );
    await callTask(await t.claim(run));
    const creator = await t.chatOf(run.chatId);
    const chat = only(await subagentsOf(t, run.chatId));

    expect(chat).toMatchObject({
      workspaceRoot: '/srv/app',
      workspaceExecutorId: 'host',
      workspacePin: 'workspace-write',
      workspaceGeneration: 3,
      projectId: creator.projectId,
      modelSelection: { selector: creator.modelSelection?.selector },
      // Its own first turn narrates the Workspace.
      workspaceTold: null,
      workspaceToldFrom: null,
    });
  });

  it('uses the selector that the operator sets for subagents', async () => {
    const other = await t.createChat();
    const selector = other.modelSelection?.selector ?? '';
    config().defaults.subagentSelector = selector;

    const { chat, first } = await spawned();
    expect(chat.modelSelection).toEqual({
      revision: 1,
      selector,
      effort: null,
    });
    expect(first.selector).toBe(selector);
  });

  describe('authority', () => {
    it.each(['default', 'bypass'] as const)(
      'gives the first Run the mode of a %s creator',
      async (mode) => {
        expect((await spawned(mode)).first.permissionMode).toBe(mode);
      },
    );

    it('uses the mode that the worker lowered, and an enabled one', async () => {
      const { run, context } = await source('bypass');
      await callTask({ ...context, permissionMode: 'default' });
      const chat = only(await subagentsOf(t, run.chatId));
      expect((await t.latestRun(chat.id)).permissionMode).toBe('default');
      expect(chat.spawnPermissionMode).toBe('default');
    });

    it('is not raised by a message from a bypass Run of another Chat', async () => {
      const { chat, first } = await spawned('default');
      await t.settle(first, 'completed');
      const { context } = await source('bypass');

      expect(await t.callWrite(context, `chat://${chat.id}`)).toMatchObject({
        status: 'success',
        delivery: 'started',
      });
      expect((await t.latestRun(chat.id)).permissionMode).toBe('default');
    });

    it('is raised by a send of the owner', async () => {
      const { chat, first } = await spawned('default');
      await t.settle(first, 'completed');
      const run = await t.send(chat.id, { permissionMode: 'bypass' });
      expect(run.permissionMode).toBe('bypass');
    });
  });

  describe('bounds', () => {
    it('refuses a subagent of a subagent', async () => {
      const { chat, first } = await spawned();
      const context = await t.claim(first);

      expect(await refused(first, context)).toMatchObject({
        status: 'error',
        type: 'unsupported_operation',
      });
      expect(await subagentsOf(t, chat.id)).toEqual([]);
    });

    it('counts only live Runs, and names the limit', async () => {
      config().runs.maxLiveSubagents = 1;
      const { run, context, first } = await spawned();

      expect(await refused(run, context)).toEqual(taskRefusal('live_limit', 1));

      await t.settle(first, 'completed');
      expect(await callTask(context)).toMatchObject({ status: 'success' });
    });

    it('lets one of two concurrent calls pass at the limit', async () => {
      config().runs.maxLiveSubagents = 1;
      const { run, context } = await source();

      const results = await Promise.all([callTask(context), callTask(context)]);

      expect(results.map(({ status }) => status).sort()).toEqual([
        'error',
        'success',
      ]);
      expect(await subagentsOf(t, run.chatId)).toHaveLength(1);
    });

    it('has no limit at null', async () => {
      config().runs.maxLiveSubagents = null;
      const { context } = await spawned();
      expect(await callTask(context)).toMatchObject({ status: 'success' });
    });

    it('refuses at the limit of the write chain and creates nothing', async () => {
      config().runs.maxWritesPerChain = 2;
      const { run, context } = await spawned();

      expect(await refused(run, context)).toEqual(
        taskRefusal('limit_reached', 2),
      );
    });

    it('keeps a place on the write chain for each answer that is due', async () => {
      config().runs.maxWritesPerChain = 4;
      const { run, context, first } = await spawned();
      expect(await callTask(context)).toMatchObject({ status: 'success' });

      // Two messages and two answers fill the chain.
      expect(await refused(run, context)).toMatchObject({
        type: 'rate_limited',
      });

      // An answer that is not due any more frees its place, not its message.
      await t.settle(first, 'cancelled');
      expect(await refused(run, context)).toMatchObject({
        type: 'rate_limited',
      });
      config().runs.maxWritesPerChain = 5;
      expect(await callTask(context)).toMatchObject({ status: 'success' });
    });

    it('refuses when no Run can start with the operator settings', async () => {
      const { run, context } = await source();
      config().tools.permissionModes = [];
      expect(await refused(run, context)).toMatchObject({
        type: 'unavailable',
      });
    });

    it('refuses in an archived Chat', async () => {
      const { run, context } = await source();
      await t.fx.db((tx) =>
        new ChatsRepository(tx).update(run.chatId, run.userId, {
          archived: true,
        }),
      );
      expect(await refused(run, context)).toMatchObject({ type: 'conflict' });
    });
  });

  it('returns the recorded result for a repeated call and creates one Chat', async () => {
    const { run, context } = await source();
    const result = await callTask(context, 'call-1');

    expect(await callTask(context, 'call-1')).toEqual(result);
    expect(await subagentsOf(t, run.chatId)).toHaveLength(1);
  });

  it('takes its locks in the order of a bash call of the same step', async () => {
    const { run, context } = await source();
    const { db } = t.fx.harness;

    // A `bash` call holds the Chat and then takes the Run. A spawn that held the
    // Run while it waited for the Chat would make the second lock time out.
    const pending = await t.fx.db(async (tx) => {
      await tx.execute(sql`SET LOCAL lock_timeout = '500ms'`);
      await new ChatsRepository(tx).lock(run.chatId, run.userId);
      const task = { call: callTask(context) };
      await vi.waitFor(async () => {
        const [row] = await db.execute<{ waiting: number }>(
          sql`SELECT count(*)::int AS waiting FROM pg_locks WHERE NOT granted`,
        );

        expect(row?.waiting).toBeGreaterThan(0);
      });
      await tx.select().from(runs).where(eq(runs.id, run.id)).for('update');

      return task;
    });

    expect(await pending.call).toMatchObject({ status: 'success' });
  });

  it('creates nothing for a stopped Run', async () => {
    const { run, context } = await source();
    await t.fx.db((tx) =>
      new RunsRepository(tx).requestCancel(run.id, run.userId),
    );
    expect(await refused(run, context)).toMatchObject({
      type: 'executor_unavailable',
    });
  });

  describe('visibility', () => {
    const listed = async () =>
      (
        await t.fx.db((tx) =>
          new ChatsRepository(tx).findByOwner(t.fx.userId, {
            archived: 'with',
          }),
        )
      ).map(({ id }) => id);

    const indexed = async (ownerUserId = t.fx.userId) =>
      (
        await t.fx.harness.tenantDb.runAs(ownerUserId, (tx) =>
          new ChatReadRepository(tx).readChatRows(ownerUserId, 0, 1000),
        )
      ).rows.map(({ chatId }) => chatId);

    it('keeps a subagent out of the Chat list and the Chat index', async () => {
      const { run, chat } = await spawned();

      expect(await listed()).toContain(run.chatId);
      expect(await listed()).not.toContain(chat.id);
      expect(await indexed()).toContain(run.chatId);
      expect(await indexed()).not.toContain(chat.id);
      // An exact locator still reads it.
      expect((await t.chatOf(chat.id)).id).toBe(chat.id);
    });

    it('keeps a subagent out of a date listing', async () => {
      const { run, chat } = await spawned();
      await t.settle(run, 'completed');

      const { rows } = await t.fx.db((tx) =>
        new ChatReadRepository(tx).listDateRows(t.fx.userId, {}, 0, 1000),
      );

      const dated = rows.map(({ chatId }) => chatId);

      expect(dated).toContain(run.chatId);
      expect(dated).not.toContain(chat.id);
    });

    it('keeps a subagent out of the digest and its counts', async () => {
      const { run, chat } = await spawned();
      const scope = { pinned: 'with', excludeId: run.chatId } as const;

      const [rows, count] = await t.fx.db((tx) => {
        const repository = new ChatsRepository(tx);

        return Promise.all([
          repository.findByOwner(t.fx.userId, { ...scope, titledOnly: true }),
          repository.countByOwner(t.fx.userId, scope),
        ]);
      });

      expect(rows.map(({ id }) => id)).not.toContain(chat.id);
      expect(count).toBe(rows.length);
    });

    it('leaves a subagent out of a search of all Chats only', async () => {
      const { run, chat, context } = await spawned();
      const word = `needle${randomUUID().replaceAll('-', '')}`;
      const index = new SearchIndexService(t.fx.harness.tenantDb);

      for (const chatId of [run.chatId, chat.id]) {
        await t.fx.db((tx) =>
          new MessagesRepository(tx).create({
            chatId,
            role: 'user',
            senderUserId: t.fx.userId,
            parts: [{ type: 'text', text: `The ${word} is here.` }],
          }),
        );
        await index.reindexChat(chatId, t.fx.userId);
      }

      const found = async (chatId?: string) =>
        (
          await t.fx.db((tx) =>
            new ChatsRepository(tx).searchByOwner(t.fx.userId, word, {
              limit: 20,
              chatId,
            }),
          )
        ).map(({ id }) => id);

      const matched = async (chatId?: string) =>
        JSON.stringify(
          await literalChats(
            { chatId, timeRange: undefined },
            {
              context,
              scope: 'chat://',
              index: 0,
              args: { patterns: [word], literal: true, ignoreCase: false },
              budget: {
                files: null,
                entries: null,
                bytes: null,
                maxFileBytes: null,
                deadlineMs: 10_000,
                limit: 20,
                pageUnits: 20_000,
                fixedReserve: 0,
              },
              deadlineAt: Date.now() + 10_000,
              admission: {
                admit: () => true,
                allows: () => true,
                refused: 0,
                recordRefusals: () => {},
              },
            },
          ),
        );

      expect(await found()).toEqual([run.chatId]);
      expect(await found(chat.id)).toEqual([chat.id]);
      expect(await matched()).toContain(run.chatId);
      expect(await matched()).not.toContain(chat.id);
      expect(await matched(chat.id)).toContain(chat.id);
    });

    it('gives a fork no spawn record', async () => {
      const { run, chat, first } = await spawned();
      await t.settle(first, 'completed');
      const { tenantDb } = t.fx.harness;

      const chatsService = new ChatsService(
        tenantDb,
        noopReindexDispatch(),
        noopEmbedDispatch(),
        noopQueryEmbedder(),
        { archive: vi.fn() },
      );

      const forkOfSubagent = await chatsService.forkChat(chat.id, t.fx.userId);

      const forkOfCreator = await chatsService.forkChat(
        run.chatId,
        t.fx.userId,
      );

      expect(await t.chatOf(forkOfSubagent.id)).toMatchObject({
        spawnedByChatId: null,
        spawnedByRunId: null,
        spawnPermissionMode: null,
      });
      expect(await listed()).toContain(forkOfSubagent.id);
      expect(await subagentsOf(t, forkOfCreator.id)).toEqual([]);
      expect(await subagentsOf(t, run.chatId)).toHaveLength(1);
    });

    it('lists the subagents of a deleted Chat and keeps their Run', async () => {
      const { run, chat, first } = await spawned();
      await t.settle(run, 'completed');
      await t.fx.db((tx) =>
        new ChatsRepository(tx).deleteById(run.chatId, run.userId),
      );

      expect(await listed()).toContain(chat.id);
      expect(await t.chatOf(chat.id)).toMatchObject({
        ownerUserId: run.userId,
        spawnedByChatId: null,
        spawnedByRunId: run.id,
        spawnPermissionMode: 'default',
      });
      expect((await t.requireRun(first.id)).status).toBe('queued');
    });
  });

  it('sends nothing for a Run that the owner stopped', async () => {
    const { chat, first } = await spawned();
    await t.fx.db((tx) =>
      new RunsRepository(tx).requestCancel(first.id, first.userId),
    );
    await t.settle(first, 'cancelled');

    expect(await t.replyJobs(first)).toHaveLength(0);
    expect(await t.chatOf(chat.id)).toBeDefined();
  });

  it('refuses a spawn record that crosses owners', async () => {
    const { run } = await source();
    const { harness } = t.fx;
    const otherId = await createUser(harness.db, 'subagents-other');

    const insert = (spawnedByChatId: string) =>
      harness.tenantDb.runAs(otherId, (tx) =>
        tx.insert(chats).values({
          ownerUserId: otherId,
          spawnedByChatId,
          spawnedByRunId: run.id,
          spawnedByToolCallId: 'call-1',
          spawnPermissionMode: 'default',
        }),
      );

    await expect(insert(run.chatId)).rejects.toMatchObject({
      cause: { code: '23503' },
    });
  });
});

describe('a subagent in the model loop', () => {
  const t = useChatMessageRunsFixture('subagents-loop', {
    runsConcurrency: 4,
    allowedTools: ['read', 'write', 'task'],
  });

  const modelOf = (chat: Chat) => chat.modelSelection?.selector ?? '';

  /** The model that each subagent of the case uses. */
  async function subagentModel(): Promise<string> {
    const model = modelOf(await t.createChat());
    t.service(InstanceConfigService).config.defaults.subagentSelector = model;

    return model;
  }

  /** A Chat whose next Run delegates once and whose later Runs only answer. */
  async function delegate(): Promise<Chat> {
    const chat = await t.createChat();
    const { models } = t.fx.harness;

    models.register(modelOf(chat), {
      kind: 'step-script',
      steps: [call('spawn-1', 'task', TASK), answer('Work is under way.')],
      beforeStep: (stepIndex) => {
        if (stepIndex === 0)
          models.register(modelOf(chat), { kind: 'complete', text: 'noted' });

        return Promise.resolve();
      },
    });
    await t.send(chat.id);

    return chat;
  }

  const answerOf = (chatId: string) =>
    vi.waitFor(
      async () => {
        const [received] = await receivedIn(t, chatId);

        if (received === undefined) throw new Error('No answer arrived.');

        return received;
      },
      { timeout: 30_000, interval: 100 },
    );

  it('returns its final reply to the Chat that created it', async () => {
    t.fx.harness.models.register(await subagentModel(), {
      kind: 'complete',
      text: 'web-2 is down.',
    });
    const chat = await delegate();

    expect(await answerOf(chat.id)).toMatchObject({
      messageKind: 'relay',
      messageBody: 'web-2 is down.',
    });

    const subagent = only(await subagentsOf(t, chat.id));
    const [task] = await t.fx.messages(subagent.id);
    const context = JSON.stringify(task?.parts);
    expect(context).toContain('This Chat is a subagent.');
    expect(context).toContain(`chat://${chat.id}`);
    expect(context).toContain(TASK.prompt);
    expect(context).not.toMatch(/read-only|bypass|permission mode/);
  });

  it('returns a failure notice when its Run fails', async () => {
    t.fx.harness.models.register(await subagentModel(), {
      kind: 'provider-error',
    });
    const chat = await delegate();

    expect(await answerOf(chat.id)).toMatchObject({
      messageKind: 'failure',
      endedRunStatus: 'failed',
    });
  });

  it('is not offered `task`', async () => {
    t.fx.harness.models.register(await subagentModel(), {
      kind: 'step-script',
      steps: [call('nested-1', 'task', TASK), answer('I did it myself.')],
    });
    const chat = await delegate();

    expect(await answerOf(chat.id)).toMatchObject({
      messageBody: 'I did it myself.',
    });

    const subagent = only(await subagentsOf(t, chat.id));
    const run = await t.latestRun(subagent.id);

    const nested = (await t.fx.events(run.id)).find(
      ({ eventType }) => eventType === 'tool.completed',
    );

    expect(nested?.payload).toMatchObject({
      output: { type: 'not_available' },
    });
    expect(await subagentsOf(t, subagent.id)).toEqual([]);
  });

  it('is created once when its creator loses the worker, and still answers', async () => {
    t.fx.harness.models.register(await subagentModel(), {
      kind: 'complete',
      text: 'web-2 is down.',
    });
    const seeded = await t.fx.seed();
    t.fx.harness.models.register(seeded.modelId, { kind: 'complete' });

    // A worker claims the Run, spawns, and is lost: no queue job names it yet.
    const run = await t.requireRun(seeded.runId);
    const context = await t.claim(run);
    await t.fx.db(async (tx) => {
      const events = new RunEventsRepository(tx);
      // What an owner send stores, so the Chat can take the answer.
      await new ChatsRepository(tx).setModelSelection(run.chatId, run.userId, {
        selector: seeded.modelId,
        effort: null,
        revision: 1,
      });
      await events.append(run.id, 'run.created', { messageId: run.messageId });
      await events.append(run.id, 'tool.requested', {
        toolCallId: 'spawn-1',
        toolName: 'task',
        input: TASK,
      });
    });
    await taskTool.execute(
      {
        ...context,
        toolCallId: 'spawn-1',
        spawnSubagent: t.service(SubagentSpawner).spawn,
      },
      TASK,
    );
    await dispatchRun({
      queue: t.fx.harness.queue,
      ...seeded,
      userId: t.fx.userId,
    });

    expect(await t.fx.terminal(run.id)).toMatchObject({
      status: 'failed',
      error: { code: 'outcome_unknown' },
    });
    expect(await answerOf(run.chatId)).toMatchObject({
      messageBody: 'web-2 is down.',
    });
    expect(await subagentsOf(t, run.chatId)).toHaveLength(1);
  });
});
