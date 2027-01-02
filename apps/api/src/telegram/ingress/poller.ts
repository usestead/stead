import { Logger } from '@nestjs/common';
import * as Sentry from '@sentry/nestjs';

import { failureKind } from '../../db/loggable-error';
import type { TenantTransactionExecutor } from '../../db/tenant-db.service';
import type { Queue } from '../../queue/queue';
import type {
  TelegramClient,
  TelegramFailure,
  TelegramUpdate,
} from '../bot-api/client';
import type { OwnerSend } from './owner-message';
import { TELEGRAM_POLL_QUEUE } from './queues';
import {
  advance,
  clearOffset,
  countFailure,
  readBot,
  saveBot,
  SupersededPollError,
  type BotState,
} from './bot-state';
import {
  TelegramUpdateHandler,
  type BotAnswer,
  type Position,
} from './update-handler';

const POLL_CRON = '* * * * *';

/** A poll waits for updates itself, so the next one follows at once. */
const NEXT_POLL_SECONDS = 0;
const FAILED_POLL_SECONDS = 15;
const MAX_FAILURES = 3;

/**
 * The poll chain of one bot (telegram-channel D1). A job reads the next
 * updates, handles them in order, and enqueues its successor. A cron restarts
 * a broken chain, and the queue keeps one job.
 */
export class TelegramPoller {
  private readonly logger = new Logger(TelegramPoller.name);

  private readonly handler: TelegramUpdateHandler;

  /** The username can change, so each process reads it one time. */
  private greeted = false;

  /** A failure that lasts is logged one time. */
  private lastFailure: TelegramFailure['kind'] | undefined;

  constructor(
    private readonly database: TenantTransactionExecutor,
    private readonly queue: Pick<
      Queue,
      'enqueue' | 'ensureQueue' | 'consume' | 'schedule'
    >,
    private readonly bot: {
      readonly id: string;
      /** Runs one request in a session that is released after it. */
      readonly request: <T>(
        send: (client: TelegramClient) => Promise<T>,
      ) => Promise<T>;
    },
    send: OwnerSend,
  ) {
    this.handler = new TelegramUpdateHandler(database, send);
  }

  async start(): Promise<void> {
    await this.queue.ensureQueue(TELEGRAM_POLL_QUEUE);
    await this.queue.consume(
      TELEGRAM_POLL_QUEUE,
      ({ botId }) => this.run(botId),
      { pollingIntervalSeconds: 0.5 },
    );
    await this.queue.schedule(
      TELEGRAM_POLL_QUEUE,
      POLL_CRON,
      { botId: this.bot.id },
      { singletonKey: this.bot.id },
    );
    await this.enqueueNext(0);
  }

  /** The queue drops it when a poll of this bot is already queued. */
  private async enqueueNext(startAfter: number): Promise<void> {
    await this.queue.enqueue(
      TELEGRAM_POLL_QUEUE,
      { botId: this.bot.id },
      { startAfter, singletonKey: this.bot.id },
    );
  }

  private async run(botId: string): Promise<void> {
    // A job of the bot that was configured before.
    if (botId !== this.bot.id) return;

    const startAfter = await this.poll().catch((error: unknown) => {
      this.logger.error(`The Telegram poll failed: ${failureKind(error)}`);

      return FAILED_POLL_SECONDS;
    });

    await this.enqueueNext(startAfter);
  }

  /** One poll. Returns the seconds until the next one. */
  async poll(): Promise<number> {
    const bot = await this.readBot();

    if ('kind' in bot) return this.waitAfter('getMe', bot);

    const updates = await this.bot.request((client) =>
      client.getUpdates(bot.nextOffset),
    );

    if (!updates.ok) return this.waitAfter('getUpdates', updates.failure);

    this.lastFailure = undefined;

    if (bot.nextOffset !== null)
      await this.database.transaction((tx) =>
        clearOffset(tx, this.bot.id, bot.revision),
      );

    return this.handleAll(updates.value, bot.revision);
  }

  /** The state of the bot, read before the poll, so the fence covers it. */
  private async readBot(): Promise<BotState | TelegramFailure> {
    if (!this.greeted) {
      const username = await this.bot.request((client) => client.getUsername());

      if (!username.ok) return username.failure;

      await this.database.transaction((tx) =>
        saveBot(tx, this.bot.id, username.value),
      );
      this.greeted = true;
    }

    const bot = await this.database.transaction((tx) =>
      readBot(tx, this.bot.id),
    );

    if (bot === undefined) throw new Error('The bot row is gone.');

    return bot;
  }

  private async handleAll(
    updates: ReadonlyArray<TelegramUpdate>,
    firstRevision: number,
  ): Promise<number> {
    const answers: Array<Promise<void>> = [];
    let revision = firstRevision;

    try {
      for (const update of updates) {
        const position = { botId: this.bot.id, revision };
        const outcome = await this.handleOne(update, position);

        if (outcome === 'retry') return FAILED_POLL_SECONDS;

        if (outcome) answers.push(this.answer(outcome));

        revision += 1;
      }
    } catch (error) {
      // Another process took over. Its own successor continues the chain.
      if (!(error instanceof SupersededPollError)) throw error;
    } finally {
      await Promise.all(answers);
    }

    return NEXT_POLL_SECONDS;
  }

  /** Handle one update. The third failure in a row moves past it. */
  private async handleOne(
    update: TelegramUpdate,
    position: Position,
  ): Promise<BotAnswer | undefined | 'retry'> {
    try {
      // The trace of a poll is dropped, so the Run of a message needs its own.
      return await Sentry.startNewTrace(() =>
        Sentry.startSpan(
          {
            name: 'handle telegram update',
            op: 'telegram.update',
            forceTransaction: true,
          },
          () => this.handler.handle(update, position),
        ),
      );
    } catch (error) {
      if (error instanceof SupersededPollError) throw error;

      const failures = await this.database.transaction((tx) =>
        countFailure(tx, position.botId, position.revision),
      );

      this.logger.error(
        `A Telegram update failed ${failures} of ${MAX_FAILURES} times: ${failureKind(error)}`,
      );

      if (failures < MAX_FAILURES) return 'retry';

      await this.database.transaction((tx) =>
        advance(tx, position.botId, {
          revision: position.revision,
          updateId: update.update_id,
        }),
      );

      return this.handler.answerFailure(update);
    }
  }

  /** One attempt. A lost answer of the bot must not hold the next update. */
  private async answer({ chatId, text }: BotAnswer): Promise<void> {
    const sent = await this.bot
      .request((client) => client.sendMessage(chatId, text))
      .catch((error: unknown) => {
        this.logger.warn(`A Telegram answer failed: ${failureKind(error)}`);
      });

    if (sent?.ok === false)
      this.logger.warn(`Telegram sendMessage failed: ${sent.failure.kind}`);
  }

  private waitAfter(method: string, failure: TelegramFailure): number {
    if (failure.kind !== this.lastFailure)
      this.logger.error(`Telegram ${method} failed: ${failure.kind}`);

    this.lastFailure = failure.kind;

    return Math.max(failure.retryAfterSeconds ?? 0, FAILED_POLL_SECONDS);
  }
}
