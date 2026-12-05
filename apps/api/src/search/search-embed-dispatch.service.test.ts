/**
 * SearchEmbedDispatchService unit tests (chat-search-embeddings, design D5) —
 * pure DI unit test, no queue engine, no database. Mirrors the enqueue
 * contract SearchReindexDispatchService already established: best-effort
 * (never throws), coalesced by singletonKey, and additionally OFF-BY-DEFAULT
 * (spec "the embedding layer is off by default") when no corpus model is
 * configured.
 */
import { Logger } from '@nestjs/common';

import { type InstanceConfigReader } from '../instance-config/instance-config.service';
import { BUILT_IN_DEFAULTS } from '../instance-config/stead-config-defaults';
import { type Queue } from '../queue/queue';
import { SEARCH_EMBED_QUEUE } from './reindex/reindex-queues';
import { SearchEmbedDispatchService } from './search-embed-dispatch.service';

function fakeInstanceConfig(embeddingModelId: string | null) {
  const config = {
    ...BUILT_IN_DEFAULTS,
    search: {
      chats: { ...BUILT_IN_DEFAULTS.search.chats, embeddingModelId },
    },
  };

  return { config } satisfies InstanceConfigReader;
}

/** A full Queue fake — only enqueue is exercised by this
 *  service, but the DI constructor type is the whole interface. */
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

describe('SearchEmbedDispatchService.enqueueChatEmbed', () => {
  it('is off-by-default: no send, when no corpus model is configured', async () => {
    const enqueue = vi.fn().mockResolvedValue('job-id');

    const service = new SearchEmbedDispatchService(
      fakeQueue({ enqueue }),
      fakeInstanceConfig(null),
    );

    await service.enqueueChatEmbed('c1', 'u1');

    expect(enqueue).not.toHaveBeenCalled();
  });

  it('enqueues with the coalescing singletonKey when a corpus model is configured', async () => {
    const enqueue = vi.fn().mockResolvedValue('job-id');

    const service = new SearchEmbedDispatchService(
      fakeQueue({ enqueue }),
      fakeInstanceConfig('model-a'),
    );

    await service.enqueueChatEmbed('c1', 'u1');

    expect(enqueue).toHaveBeenCalledWith(
      SEARCH_EMBED_QUEUE,
      { chatId: 'c1', ownerUserId: 'u1' },
      { singletonKey: 'c1' },
    );
  });

  it('is best-effort: a failed enqueue is swallowed (logged), never thrown', async () => {
    const warnSpy = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => {});

    const enqueue = vi.fn().mockRejectedValue(new Error('queue down'));

    const service = new SearchEmbedDispatchService(
      fakeQueue({ enqueue }),
      fakeInstanceConfig('model-a'),
    );

    await expect(service.enqueueChatEmbed('c1', 'u1')).resolves.toBeUndefined();
    expect(warnSpy).toHaveBeenCalledTimes(1);
    warnSpy.mockRestore();
  });
});

/**
 * enqueueChatEmbedStrict (chat-search-embeddings/operations, layer 7, review
 * finding) — the opposite contract from enqueueChatEmbed above, for the ONE
 * caller (`backfill`) that must know whether its enqueues actually happened.
 */
describe('SearchEmbedDispatchService.enqueueChatEmbedStrict', () => {
  it('enqueues with the coalescing singletonKey, same shape as the best-effort method', async () => {
    const enqueue = vi.fn().mockResolvedValue('job-id');

    const service = new SearchEmbedDispatchService(
      fakeQueue({ enqueue }),
      fakeInstanceConfig('model-a'),
    );

    await service.enqueueChatEmbedStrict('c1', 'u1');

    expect(enqueue).toHaveBeenCalledWith(
      SEARCH_EMBED_QUEUE,
      { chatId: 'c1', ownerUserId: 'u1' },
      { singletonKey: 'c1' },
    );
  });

  it('propagates a failed enqueue instead of swallowing it — the whole point of the strict variant', async () => {
    const enqueue = vi.fn().mockRejectedValue(new Error('queue down'));

    const service = new SearchEmbedDispatchService(
      fakeQueue({ enqueue }),
      fakeInstanceConfig('model-a'),
    );

    await expect(service.enqueueChatEmbedStrict('c1', 'u1')).rejects.toThrow(
      'queue down',
    );
  });
});
