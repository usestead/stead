/**
 * What a Chat and its owner do with a subagent (subagents): `stop` ends its
 * Run, the owner lists the subagents of a Chat, and the live record of a
 * subagent names the Chat that created it.
 *
 * Needs TEST_DATABASE_URL; run by `test:integration`.
 */

import { randomUUID } from 'node:crypto';

import { NotFoundException } from '@nestjs/common';

import { formatChatLocator } from '../chats/chat-locator';
import { ChatsRepository, MessagesRepository } from '../chats/chats-repository';
import { SubagentsController } from '../chats/subagents.controller';
import { type Run } from '../db/schema';
import { useChatMessageRunsFixture } from '../testing/chat-message-runs.test-fixture';
import { createUser } from '../testing/worker-harness';
import { stopTool } from '../tools/stop';
import { taskTool } from '../tools/task';
import { type ToolContext } from '../tools/types';
import { SubagentSpawner } from './chat-messages/subagent-spawner.service';
import { requestRunCancel } from './run-cancellation';
import { RunWaitService } from './run-wait.service';
import { RunEventsRepository, RunsRepository } from './runs-repository';
import { isDelegatedRun } from './started-by-owner';

if (!process.env['TEST_DATABASE_URL']) {
  throw new Error(
    'subagents-control.integration.test.ts requires TEST_DATABASE_URL; run it with `pnpm --filter api test:integration`.',
  );
}

vi.setConfig({ testTimeout: 60_000 });

describe('the control of a subagent', () => {
  const t = useChatMessageRunsFixture('subagents-control');

  const withPorts = (context: ToolContext): ToolContext => ({
    ...context,
    toolCallId: randomUUID(),
    // No Machine: a subagent needs none.
    localMachine: undefined,
    spawnSubagent: t.service(SubagentSpawner).spawn,
    cancelRun: (tx, run) =>
      requestRunCancel(tx, t.service(RunWaitService), run),
  });

  async function spawned(title = 'Check hosts') {
    const run = await t.sourceRun();
    const context = withPorts(await t.claim(run));
    const chatId = await spawnFrom(context, title);

    return { run, context, chatId, first: await t.latestRun(chatId) };
  }

  async function spawnFrom(context: ToolContext, title: string) {
    const result = await taskTool.execute(
      { ...context, toolCallId: randomUUID() },
      { title, prompt: 'List each host that is down.' },
    );

    if (result.status !== 'success') throw new Error(result.message);

    return String(result['path']).replace('chat://', '');
  }

  const stop = (context: ToolContext, ...jobs: Array<string>) =>
    Promise.resolve(stopTool.execute(context, { jobs }));

  /** A Run on a host message with the origin `owner`, as a monitor starts it. */
  const hostRun = ({ chatId, userId, modelId }: Run): Promise<Run> =>
    t.fx.db(async (tx) => {
      const message = await new MessagesRepository(tx).create({
        chatId,
        role: 'user',
        senderUserId: null,
        parts: [],
      });

      const run = await new RunsRepository(tx).create({
        chatId,
        messageId: message.id,
        userId,
        modelId,
        origin: 'owner',
      });

      await new RunEventsRepository(tx).append(run.id, 'run.created', {
        messageId: message.id,
      });

      return run;
    });

  it('marks each Run of a subagent that the owner did not start', async () => {
    const { run, chatId, first } = await spawned();

    const delegated = (of: Run) => t.fx.db((tx) => isDelegatedRun(tx, of));

    expect(await delegated(run)).toBe(false);
    expect(await delegated(first)).toBe(true);
    await t.settle(first, 'completed');

    const woken = await hostRun(first);
    expect(await delegated(woken)).toBe(true);
    await t.settle(woken, 'completed');
    expect(await delegated(await t.send(chatId))).toBe(false);
  });

  describe('stop', () => {
    it('requests the end of its Run and reports a Run that has not settled', async () => {
      const { context, chatId, first } = await spawned();

      expect(await stop(context, formatChatLocator(chatId))).toEqual({
        status: 'success',
        jobs: [],
        subagents: [{ subagent: formatChatLocator(chatId), state: 'running' }],
      });
      expect((await t.requireRun(first.id)).cancelRequestedAt).not.toBeNull();
    });

    it('reports a Run that settles in time, in either case of the scheme', async () => {
      const { context, chatId, first } = await spawned();
      const stopping = stop(context, `CHAT://${chatId}`);
      await vi.waitFor(async () => {
        expect((await t.requireRun(first.id)).cancelRequestedAt).not.toBeNull();
      });
      await t.settle(first, 'cancelled');

      expect(await stopping).toMatchObject({
        subagents: [{ state: 'cancelled' }],
      });
    });

    it('reports the last state of an idle subagent', async () => {
      const { context, chatId, first } = await spawned();
      await t.settle(first, 'completed');

      expect(await stop(context, formatChatLocator(chatId))).toMatchObject({
        subagents: [{ state: 'completed' }],
      });
    });

    it('leaves a Run that the owner started there', async () => {
      const { context, chatId, first } = await spawned();
      await t.settle(first, 'completed');
      const owners = await t.send(chatId);

      expect(await stop(context, formatChatLocator(chatId))).toMatchObject({
        subagents: [{ state: 'running', owner_at_work: true }],
      });
      expect((await t.requireRun(owners.id)).cancelRequestedAt).toBeNull();
    });

    it('stops a Run that a monitor started, although its origin is the owner', async () => {
      const { context, chatId, first } = await spawned();
      await t.settle(first, 'completed');
      const woken = await hostRun(first);

      expect(await stop(context, formatChatLocator(chatId))).toEqual({
        status: 'success',
        jobs: [],
        subagents: [{ subagent: formatChatLocator(chatId), state: 'running' }],
      });
      expect((await t.requireRun(woken.id)).cancelRequestedAt).not.toBeNull();
    });

    it('stops nothing when one locator names another Chat', async () => {
      const { context, chatId, first } = await spawned();
      const other = await spawned();

      expect(
        await stop(
          context,
          formatChatLocator(chatId),
          formatChatLocator(other.chatId),
        ),
      ).toMatchObject({ status: 'error', type: 'not_found' });

      for (const run of [first, other.first]) {
        expect((await t.requireRun(run.id)).cancelRequestedAt).toBeNull();
      }
    });

    it.each(['chat://', `chat://${randomUUID()}/3`, 'kb://notes'])(
      'refuses %s before any read',
      async (locator) => {
        const { context } = await spawned();

        expect(await stop(context, locator)).toMatchObject({
          status: 'error',
          type: 'invalid_input',
        });
      },
    );
  });

  describe('the list of the owner', () => {
    const list = (userId: string, chatId: string) =>
      new SubagentsController(t.fx.harness.tenantDb).listSubagents(
        userId,
        chatId,
      );

    it('holds the subagents of one Chat, newest first, with their state', async () => {
      const { run, context, chatId, first } = await spawned('First');
      const second = await spawnFrom(context, 'Second');
      await t.settle(first, 'failed');
      await spawned('Of another Chat');

      expect((await list(run.userId, run.chatId)).items).toMatchObject([
        { chatId: second, title: 'Second', runStatus: 'queued' },
        { chatId, title: 'First', runStatus: 'failed' },
      ]);
    });

    it('is empty for a Chat without one', async () => {
      const run = await t.sourceRun();
      expect(await list(run.userId, run.chatId)).toEqual({ items: [] });
    });

    it("answers 404 for another owner's Chat", async () => {
      const { run } = await spawned();
      const stranger = await createUser(t.fx.harness.db, 'subagents-stranger');

      await expect(list(stranger, run.chatId)).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  it('keeps the creator on the live record only', async () => {
    const { run, chatId } = await spawned();

    const find = (filter: { subagents?: 'with' }) =>
      t.fx.db((tx) =>
        new ChatsRepository(tx).findByOwner(run.userId, {
          ids: [chatId],
          ...filter,
        }),
      );

    expect(await find({})).toEqual([]);
    expect(await find({ subagents: 'with' })).toMatchObject([
      { id: chatId, spawnedByChatId: run.chatId },
    ]);
  });
});
