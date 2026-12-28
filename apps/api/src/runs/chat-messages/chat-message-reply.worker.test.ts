import { Logger } from '@nestjs/common';

import { type ChatMessageReplyJob } from '../../queue/generated/queue-protocol';
import { type ConsumeOptions, type QueueConsumer } from '../../queue/queue';
import { asDouble } from '../../testing/support';
import { CHAT_MESSAGE_REPLIES_QUEUE } from '../run-queues';
import { ChatMessageReplyWorker } from './chat-message-reply.worker';

const job: ChatMessageReplyJob = {
  runId: 'aaaaaaaa-0000-4000-8000-000000000001',
  userId: 'owner-1',
};

function setup(concurrency: number | null) {
  const ensureQueue = vi.fn<() => Promise<void>>().mockResolvedValue();

  const consume = vi
    .fn<
      (
        queue: typeof CHAT_MESSAGE_REPLIES_QUEUE,
        handler: (job: ChatMessageReplyJob) => Promise<void>,
        options: ConsumeOptions,
      ) => Promise<void>
    >()
    .mockResolvedValue();

  const concurrencyFor = vi.fn(() => concurrency);

  const send = vi
    .fn<(job: ChatMessageReplyJob) => Promise<void>>()
    .mockResolvedValue();

  const worker = new ChatMessageReplyWorker(
    asDouble<QueueConsumer>({ ensureQueue, consume }),
    { concurrencyFor },
    { send },
  );

  return { worker, ensureQueue, consume, concurrencyFor, send };
}

afterEach(() => vi.restoreAllMocks());

describe('ChatMessageReplyWorker', () => {
  it('registers nothing on a process that executes no Runs', async () => {
    const t = setup(null);
    await t.worker.onApplicationBootstrap();

    expect(t.concurrencyFor).toHaveBeenCalledExactlyOnceWith('runs');
    expect(t.ensureQueue).not.toHaveBeenCalled();
    expect(t.consume).not.toHaveBeenCalled();
  });

  it.each([
    [4, 4],
    [40, 16],
  ])(
    'consumes its queue at concurrency %i as %i, and sends each job',
    async (configured, concurrency) => {
      const t = setup(configured);
      await t.worker.onApplicationBootstrap();

      expect(t.ensureQueue).toHaveBeenCalledExactlyOnceWith(
        CHAT_MESSAGE_REPLIES_QUEUE,
      );
      expect(t.consume).toHaveBeenCalledExactlyOnceWith(
        CHAT_MESSAGE_REPLIES_QUEUE,
        expect.any(Function),
        { pollingIntervalSeconds: 0.5, concurrency },
      );

      await t.consume.mock.calls[0]?.[1](job);
      expect(t.send).toHaveBeenCalledExactlyOnceWith(job);
    },
  );

  it('fails the job with the kind of the error, and never with its text', async () => {
    const t = setup(1);
    const log = vi.spyOn(Logger.prototype, 'error').mockReturnValue();
    t.send.mockRejectedValue(
      Object.assign(new Error('row contains the reply'), { code: '23514' }),
    );
    await t.worker.onApplicationBootstrap();

    const message = `Could not send the reply of Run ${job.runId} to another Chat: 23514`;

    await expect(t.consume.mock.calls[0]?.[1](job)).rejects.toStrictEqual(
      new Error(message),
    );
    expect(log).toHaveBeenCalledExactlyOnceWith(message);
  });

  it('carries the ids of the Run and of its owner only', () => {
    expect(
      CHAT_MESSAGE_REPLIES_QUEUE.parse?.({ ...job, body: 'the reply' }),
    ).toEqual(job);
    expect(CHAT_MESSAGE_REPLIES_QUEUE).toMatchObject({
      name: 'chat-message-replies',
      options: { retryLimit: 5, retryBackoff: true },
    });
  });
});
