import { Logger } from '@nestjs/common';

import { type Queue } from '../queue/queue';
import { SEARCH_REINDEX_QUEUE } from './reindex/reindex-queues';
import { SearchReindexDispatchService } from './search-reindex-dispatch.service';

function fakeQueue(overrides: { enqueue: Queue['enqueue'] }): Queue {
  return {
    ...overrides,
    ensureQueue: vi.fn(),
    consume: vi.fn(),
    schedule: vi.fn(),
    unschedule: vi.fn(),
    cancel: vi.fn(),
    jobState: vi.fn(),
  };
}

describe('SearchReindexDispatchService.enqueueChatReindex', () => {
  afterEach(() => vi.restoreAllMocks());

  it('enqueues an owner-scoped chat with its singleton key', async () => {
    const enqueue = vi.fn().mockResolvedValue('job-id');

    const service = new SearchReindexDispatchService(fakeQueue({ enqueue }));

    await service.enqueueChatReindex('chat-1', 'owner-1');

    expect(enqueue).toHaveBeenCalledWith(
      SEARCH_REINDEX_QUEUE,
      { chatId: 'chat-1', ownerUserId: 'owner-1' },
      { singletonKey: 'chat-1' },
    );
  });

  it('swallows a failed enqueue and logs the chat id', async () => {
    const warnSpy = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => {});

    const enqueue = vi.fn().mockRejectedValue(new Error('queue down'));

    const service = new SearchReindexDispatchService(fakeQueue({ enqueue }));

    await expect(
      service.enqueueChatReindex('chat-1', 'owner-1'),
    ).resolves.toBeUndefined();
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0]?.[0]).toContain('chat-1');
    expect(warnSpy.mock.calls[0]?.[0]).toContain('discovery sweep');
  });
});
