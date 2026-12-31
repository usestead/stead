import type { TenantTransactionExecutor } from '../../db/tenant-db.service';
import type { Queue } from '../../queue/queue';
import { asDouble } from '../../testing/support';
import type { TelegramBot } from '../bot-api/telegram-bot';
import { TELEGRAM_POLL_QUEUE } from './queues';
import { TelegramChannelService } from './telegram-channel.service';

const queue = (): Pick<
  Queue,
  'enqueue' | 'ensureQueue' | 'consume' | 'schedule' | 'unschedule'
> => ({
  enqueue: () => Promise.resolve('job'),
  ensureQueue: () => Promise.resolve(),
  consume: () => Promise.resolve('consumer'),
  schedule: () => Promise.resolve(),
  unschedule: () => Promise.resolve(),
});

async function boot(configured: TelegramBot['configured']) {
  const q = queue();
  const consume = vi.spyOn(q, 'consume');
  const schedule = vi.spyOn(q, 'schedule');
  const unschedule = vi.spyOn(q, 'unschedule');

  await new TelegramChannelService(
    q,
    { configured, request: () => Promise.reject(new Error('unused')) },
    asDouble<TenantTransactionExecutor>({}),
    { send: vi.fn(), isOpen: vi.fn() },
  ).onApplicationBootstrap();

  return { consume, schedule, unschedule };
}

describe('TelegramChannelService', () => {
  it('polls the configured bot', async () => {
    const { consume, schedule, unschedule } = await boot({
      token: '42:a',
      botId: '42',
      apiOrigin: 'https://x',
    });

    expect(consume).toHaveBeenCalledOnce();
    expect(schedule).toHaveBeenCalledWith(
      TELEGRAM_POLL_QUEUE,
      '* * * * *',
      { botId: '42' },
      { singletonKey: '42' },
    );
    expect(unschedule).not.toHaveBeenCalled();
  });

  it('ends the schedule of a bot that is not configured any more', async () => {
    const { consume, schedule, unschedule } = await boot(undefined);

    expect(unschedule).toHaveBeenCalledWith(TELEGRAM_POLL_QUEUE);
    expect(consume).not.toHaveBeenCalled();
    expect(schedule).not.toHaveBeenCalled();
  });
});
