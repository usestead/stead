import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';

import { failureKind } from '../../db/loggable-error';
import {
  WorkerProfileService,
  type WorkerConcurrencyResolver,
} from '../../instance-config/worker-profile.service';
import { type ChatMessageReplyJob } from '../../queue/generated/queue-protocol';
import { QUEUE, type QueueConsumer } from '../../queue/queue';
import { CHAT_MESSAGE_REPLIES_QUEUE } from '../run-queues';
import { ChatMessageReplyService } from './chat-message-reply.service';

/** Consumes the replies that ended Runs owe, on a process that executes Runs. */
@Injectable()
export class ChatMessageReplyWorker implements OnApplicationBootstrap {
  private readonly logger = new Logger(ChatMessageReplyWorker.name);

  constructor(
    @Inject(QUEUE)
    private readonly queue: QueueConsumer,
    @Inject(WorkerProfileService)
    private readonly profile: WorkerConcurrencyResolver,
    @Inject(ChatMessageReplyService)
    private readonly replies: Pick<ChatMessageReplyService, 'send'>,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const concurrency = this.profile.concurrencyFor('runs');

    if (concurrency === null) return;

    await this.queue.ensureQueue(CHAT_MESSAGE_REPLIES_QUEUE);
    await this.queue.consume(
      CHAT_MESSAGE_REPLIES_QUEUE,
      (job) => this.handle(job),
      { pollingIntervalSeconds: 0.5, concurrency: Math.min(concurrency, 16) },
    );
  }

  private async handle(job: ChatMessageReplyJob): Promise<void> {
    const failure = await this.replies
      .send(job)
      .then(() => undefined, failureKind);

    if (failure === undefined) return;

    // The queue stores the error of a failed job, and the text of a database
    // error can hold the reply, so only the kind of the failure goes on.
    const message = `Could not send the reply of Run ${job.runId} to another Chat: ${failure}`;
    this.logger.error(message);
    throw new Error(message);
  }
}
