import { createHash } from 'node:crypto';

import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';

import { ChatsRepository } from '../../chats/chats-repository';
import { failureKind } from '../../db/loggable-error';
import type { Run } from '../../db/schema';
import {
  TenantDbService,
  type Db,
  type TenantRunner,
} from '../../db/tenant-db.service';
import type { TelegramReplyJob } from '../../queue/generated/queue-protocol';
import { QUEUE, type Queue } from '../../queue/queue';
import { TELEGRAM_REPLIES_QUEUE } from '../../runs/run-queues';
import { repliesOf } from '../../runs/run-replies';
import { RunsRepository } from '../../runs/runs-repository';
import { TelegramBot } from '../bot-api/telegram-bot';
import { TelegramLinksRepository } from '../links/telegram-links.repository';
import { composeParts } from './compose-parts';

const RUN_FAILED = 'The work in Stead failed. Open Stead to see why.';
const UNTITLED = 'Another Chat';
const REPLACED = 'This reply was replaced in Stead before its end was sent.';

type Part = {
  readonly accountId: string;
  readonly text: string;
  readonly isLast: boolean;
  readonly named: boolean;
};

/**
 * Sends what an ended Run replied, one part for each job (telegram-channel
 * D7). A failed job repeats its own part alone.
 */
@Injectable()
export class TelegramReplyWorker implements OnApplicationBootstrap {
  private readonly logger = new Logger(TelegramReplyWorker.name);

  constructor(
    @Inject(QUEUE)
    private readonly queue: Pick<Queue, 'enqueue' | 'ensureQueue' | 'consume'>,
    @Inject(TenantDbService)
    private readonly tenantDb: TenantRunner,
    @Inject(TelegramBot)
    private readonly bot: Pick<TelegramBot, 'configured' | 'request'>,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (this.bot.configured === undefined) return;

    await this.queue.ensureQueue(TELEGRAM_REPLIES_QUEUE);
    await this.queue.consume(TELEGRAM_REPLIES_QUEUE, (job) => this.send(job), {
      pollingIntervalSeconds: 0.5,
      concurrency: 4,
    });
  }

  async send(job: TelegramReplyJob): Promise<void> {
    const part = await this.tenantDb
      .runAs(job.userId, (tx) => partOf(tx, job))
      .catch((error: unknown) => {
        // The queue stores the error of a job, and a database error can hold
        // the reply.
        throw new Error(`No reply was read: ${failureKind(error)}`);
      });

    if (part === undefined) return;

    const sent = await this.bot.request((client) =>
      client.sendMessage(part.accountId, part.text),
    );

    if (sent.ok) {
      if (!part.isLast)
        await this.enqueue({
          ...job,
          part: job.part + 1,
          rateLimits: 0,
          named: part.named,
        });

      return;
    }

    const { kind, retryAfterSeconds = 1 } = sent.failure;

    if (kind === 'rate_limit')
      return this.enqueue(
        { ...job, rateLimits: job.rateLimits + 1 },
        retryAfterSeconds,
      );

    const message = `Telegram did not take the reply of Run ${job.runId}: ${kind}`;

    this.logger.warn(message);

    // The owner blocked the bot, so a repeat cannot help.
    if (kind === 'forbidden') return;

    throw new Error(message);
  }

  /** The id names the part, so a repeated job cannot start a second chain. */
  private async enqueue(job: TelegramReplyJob, startAfter = 0): Promise<void> {
    await this.queue.enqueue(TELEGRAM_REPLIES_QUEUE, job, {
      id: jobIdOf(job),
      startAfter,
    });
  }
}

function jobIdOf({ runId, part, rateLimits }: TelegramReplyJob): string {
  const hash = createHash('sha256')
    .update(`${runId}:${part}:${rateLimits}`)
    .digest('hex');

  // The form of a version 8 UUID, which is for ids of one's own making.
  return [
    hash.slice(0, 8),
    hash.slice(8, 12),
    `8${hash.slice(13, 16)}`,
    `8${hash.slice(17, 20)}`,
    hash.slice(20, 32),
  ].join('-');
}

async function partOf(
  tx: Db,
  { runId, userId, part, named }: TelegramReplyJob,
): Promise<Part | undefined> {
  const links = new TelegramLinksRepository(tx, userId);
  const link = await links.findAccount();
  const run = await new RunsRepository(tx).findById(runId, userId);

  if (link === undefined || run === undefined) return undefined;

  const chat = await new ChatsRepository(tx).findById(run.chatId, userId);

  // The first part decides, so `/new` between two parts moves no cut.
  const isNamed = named ?? run.chatId !== link.currentChatId;

  const parts = composeParts(
    await textsOf(tx, run),
    isNamed ? (chat?.title ?? UNTITLED) : undefined,
  );

  const text = parts[part];

  if (text !== undefined)
    return {
      accountId: link.accountId,
      text,
      isLast: part === parts.length - 1,
      named: isNamed,
    };

  // A part went out, and then a Regenerate took the reply of this Run.
  return part === 0
    ? undefined
    : {
        accountId: link.accountId,
        text: REPLACED,
        isLast: true,
        named: isNamed,
      };
}

function textsOf(tx: Db, run: Run): Promise<Array<string>> | Array<string> {
  if (run.status === 'completed') return repliesOf(tx, run);

  return run.status === 'failed' || run.status === 'expired'
    ? [RUN_FAILED]
    : [];
}
