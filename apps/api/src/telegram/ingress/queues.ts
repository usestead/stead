import {
  telegramPollsChannel,
  type TelegramPoll,
} from '../../queue/generated/queue-protocol';
import { defineQueue } from '../../queue/queue';

/** One poll chain per bot: a stately queue keyed by the bot. */
export const TELEGRAM_POLL_QUEUE = defineQueue<TelegramPoll>({
  name: telegramPollsChannel.address,
  options: telegramPollsChannel.options,
  parse: (data) => telegramPollsChannel.payload.parse(data),
});
