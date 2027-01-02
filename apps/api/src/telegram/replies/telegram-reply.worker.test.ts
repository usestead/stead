import { Logger } from '@nestjs/common';

import { ChatsRepository } from '../../chats/chats-repository';
import type { Chat, Run } from '../../db/schema';
import type { Db } from '../../db/tenant-db.service';
import type { TelegramReplyJob } from '../../queue/generated/queue-protocol';
import type { Queue } from '../../queue/queue';
import { TELEGRAM_REPLIES_QUEUE } from '../../runs/run-queues';
import * as runReplies from '../../runs/run-replies';
import { RunsRepository } from '../../runs/runs-repository';
import { asDouble } from '../../testing/support';
import type { TelegramClient, TelegramFailure } from '../bot-api/client';
import type { TelegramBot } from '../bot-api/telegram-bot';
import { TelegramLinksRepository } from '../links/telegram-links.repository';
import { TelegramReplyWorker } from './telegram-reply.worker';

const RUN = '3c1f9a2e-8b4d-4e6a-9f10-2d7c5b8e1a43';
const job = { runId: RUN, userId: 'owner', part: 0, rateLimits: 0 };
const UUID = /^[\da-f]{8}-[\da-f]{4}-8[\da-f]{3}-8[\da-f]{3}-[\da-f]{12}$/u;

function setup({
  status = 'completed',
  replies = ['One', 'Two'],
  current = 'chat-1',
  title = 'Plans',
  linked = true,
  failure,
}: {
  status?: Run['status'] | null;
  replies?: Array<string>;
  current?: string | null;
  title?: string | null;
  linked?: boolean;
  failure?: TelegramFailure;
} = {}) {
  vi.spyOn(TelegramLinksRepository.prototype, 'findAccount').mockResolvedValue(
    linked ? { accountId: '77', currentChatId: current } : undefined,
  );
  vi.spyOn(RunsRepository.prototype, 'findById').mockResolvedValue(
    status === null
      ? undefined
      : asDouble<Run>({ id: RUN, chatId: 'chat-1', status }),
  );
  vi.spyOn(ChatsRepository.prototype, 'findById').mockResolvedValue(
    asDouble<Chat>({ title }),
  );
  const read = vi.spyOn(runReplies, 'repliesOf').mockResolvedValue(replies);

  const warn = vi
    .spyOn(Logger.prototype, 'warn')
    .mockImplementation(() => undefined);

  const sendMessage = vi
    .fn<TelegramClient['sendMessage']>()
    .mockResolvedValue(
      failure ? { ok: false, failure } : { ok: true, value: {} },
    );

  const queue: Pick<Queue, 'enqueue' | 'ensureQueue' | 'consume'> = {
    enqueue: () => Promise.resolve('job'),
    ensureQueue: () => Promise.resolve(),
    consume: () => Promise.resolve('consumer'),
  };

  const enqueue = vi.spyOn(queue, 'enqueue');
  const ensureQueue = vi.spyOn(queue, 'ensureQueue');
  const consume = vi.spyOn(queue, 'consume');

  const bot = {
    configured: { token: '1:a', botId: '1', apiOrigin: 'https://x' },
    request: <T>(send: (client: TelegramClient) => Promise<T>) =>
      send(asDouble<TelegramClient>({ sendMessage })),
  };

  const make = (over: Partial<Pick<TelegramBot, 'configured'>> = {}) =>
    new TelegramReplyWorker(
      queue,
      { runAs: (_owner, work) => work(asDouble<Db>({})) },
      { ...bot, ...over },
    );

  return {
    read,
    warn,
    sendMessage,
    enqueue,
    ensureQueue,
    consume,
    make,
    send: (over: Partial<TelegramReplyJob> = {}) =>
      make().send({ ...job, ...over }),
  };
}

afterEach(() => vi.restoreAllMocks());

describe('TelegramReplyWorker', () => {
  it('sends one part and enqueues the next', async () => {
    const t = setup();
    await t.send();

    expect(t.sendMessage).toHaveBeenCalledExactlyOnceWith('77', 'One');
    expect(t.enqueue).toHaveBeenCalledExactlyOnceWith(
      TELEGRAM_REPLIES_QUEUE,
      { ...job, part: 1, named: false },
      expect.objectContaining({ startAfter: 0 }),
    );
    expect(t.enqueue.mock.calls[0]?.[2]?.id).toMatch(UUID);
  });

  it('ends after the last part', async () => {
    const t = setup();
    await t.send({ part: 1, rateLimits: 2 });

    expect(t.sendMessage).toHaveBeenCalledExactlyOnceWith('77', 'Two');
    expect(t.enqueue).not.toHaveBeenCalled();
  });

  it('repeats a limited part under a new id after the wait', async () => {
    const t = setup({ failure: { kind: 'rate_limit', retryAfterSeconds: 30 } });
    await t.send();
    await t.send();
    await t.send({ rateLimits: 1 });

    const calls = t.enqueue.mock.calls.map(([, data, options]) => ({
      data,
      ...options,
    }));

    expect(calls).toMatchObject([
      { data: { ...job, rateLimits: 1 }, startAfter: 30 },
      { data: { ...job, rateLimits: 1 }, startAfter: 30 },
      { data: { ...job, rateLimits: 2 }, startAfter: 30 },
    ]);
    // A repeated job names the same successor, and a new count a new one.
    expect(calls[1]?.id).toBe(calls[0]?.id);
    expect(calls[2]?.id).not.toBe(calls[0]?.id);
  });

  it('waits a second when Telegram names no time', async () => {
    const t = setup({ failure: { kind: 'rate_limit' } });
    await t.send();

    expect(t.enqueue.mock.calls[0]?.[2]?.startAfter).toBe(1);
  });

  it('gives up when the owner blocked the bot', async () => {
    const t = setup({ failure: { kind: 'forbidden' } });
    await t.send();

    expect(t.enqueue).not.toHaveBeenCalled();
    expect(t.warn).toHaveBeenCalledWith(
      `Telegram did not take the reply of Run ${RUN}: forbidden`,
    );
  });

  it('fails the job for each other failure, so the queue repeats it', async () => {
    const t = setup({ failure: { kind: 'unreachable' } });

    await expect(t.send()).rejects.toThrow(
      `Telegram did not take the reply of Run ${RUN}: unreachable`,
    );
    expect(t.enqueue).not.toHaveBeenCalled();
    expect(t.warn).toHaveBeenCalledOnce();
  });

  it('keeps the text of a database error out of the job', async () => {
    const t = setup();
    t.read.mockRejectedValue(new Error('holds the reply'));

    await expect(t.send()).rejects.toThrow(/^No reply was read: Error$/u);
  });

  it.each([
    ['without a link', { linked: false }],
    ['for a Run that is gone', { status: null }],
    ['for a cancelled Run', { status: 'cancelled' as const }],
    ['for a Run without visible text', { replies: [] }],
  ])('sends nothing %s', async (_name, state) => {
    const t = setup(state);
    await t.send();

    expect(t.sendMessage).not.toHaveBeenCalled();
    expect(t.enqueue).not.toHaveBeenCalled();
  });

  it('says so when the reply was replaced after a part of it went out', async () => {
    const t = setup({ replies: [] });
    await t.send({ part: 2 });

    expect(t.sendMessage).toHaveBeenCalledExactlyOnceWith(
      '77',
      'This reply was replaced in Stead before its end was sent.',
    );
    expect(t.enqueue).not.toHaveBeenCalled();

    const unlinked = setup({ replies: [], linked: false });
    await unlinked.send({ part: 2 });
    expect(unlinked.sendMessage).not.toHaveBeenCalled();
  });

  it.each(['failed', 'expired'] as const)(
    'sends one fixed sentence for a Run that is %s',
    async (status) => {
      const t = setup({ status });
      await t.send();

      expect(t.sendMessage).toHaveBeenCalledExactlyOnceWith(
        '77',
        'The work in Stead failed. Open Stead to see why.',
      );
      expect(t.read).not.toHaveBeenCalled();
      expect(t.enqueue).not.toHaveBeenCalled();
    },
  );

  it.each([
    [{ current: 'chat-2' }, 'Plans\n\nOne'],
    [{ current: null, title: null }, 'Another Chat\n\nOne'],
  ])('names a Chat that is not the current one: %j', async (state, text) => {
    const t = setup(state);
    await t.send();

    expect(t.sendMessage).toHaveBeenCalledWith('77', text);
  });

  it('keeps the cuts of the first part when the Chat or its title changes', async () => {
    const text = 'x'.repeat(9000);
    const before = setup({ current: 'chat-2', title: null, replies: [text] });
    await before.send();
    const [, next] = before.enqueue.mock.calls[0] ?? [];
    expect(next).toEqual({ ...job, part: 1, named: true });

    const after = setup({ title: 'A longer title', replies: [text] });
    await after.send({ part: 1, named: true });
    await after.send({ part: 2, named: true });

    const sent = [before, after].flatMap((t) =>
      t.sendMessage.mock.calls.map(([, part]) => part),
    );

    expect(sent.join('')).toBe(`Another Chat\n\n${text}`);
  });

  it('consumes its queue only with a bot', async () => {
    const t = setup();
    await t.make({ configured: undefined }).onApplicationBootstrap();
    expect(t.consume).not.toHaveBeenCalled();

    await t.make().onApplicationBootstrap();
    expect(t.ensureQueue).toHaveBeenCalledWith(TELEGRAM_REPLIES_QUEUE);
    await t.consume.mock.calls[0]?.[1](job, { id: 'j', queue: 'q' });
    expect(t.sendMessage).toHaveBeenCalledOnce();
  });
});
