import {
  KnowledgeFilesystemAdapter,
  type KnowledgeFilesystemBinding,
} from './knowledge-filesystem';
import { KnowledgeToolRuntimeResolver } from './knowledge-tool-runtime-resolver';
import { type KnowledgeSpaceBindingResolver } from './spaces/knowledge-space.service';

const binding: KnowledgeFilesystemBinding & { name: string } = {
  id: '6f5d8a0f-7dd3-4f6b-b6ed-9e0f0b1c2d3e',
  name: 'Personal',
  root: '/srv/knowledge',
  directory: '/srv/knowledge/6f5d8a0f-7dd3-4f6b-b6ed-9e0f0b1c2d3e',
};

function bindingResolver(
  overrides: Partial<KnowledgeSpaceBindingResolver> = {},
): KnowledgeSpaceBindingResolver {
  return {
    resolveBindingForOwnerById: () => Promise.resolve(undefined),
    listForOwnerPage: () => Promise.resolve({ rows: [] }),
    ...overrides,
  };
}

describe('KnowledgeToolRuntimeResolver', () => {
  it('passes trusted owner and explicit ID to current binding resolution', async () => {
    const resolveBindingForOwnerById = vi.fn(() => Promise.resolve(binding));

    const resolver = new KnowledgeToolRuntimeResolver(
      bindingResolver({ resolveBindingForOwnerById }),
    );

    await expect(
      resolver.resolveBindingForOwnerById('owner-a', binding.id),
    ).resolves.toBe(binding);
    expect(resolveBindingForOwnerById).toHaveBeenCalledWith(
      'owner-a',
      binding.id,
    );
  });

  it('maps a bounded storage page and emits its deterministic next cursor', async () => {
    const createdAt = new Date('2026-08-23T12:00:00.000Z');

    const rows = Array.from({ length: 100 }, (_entry, index) => ({
      knowledgeSpaceId: `space-${String(index).padStart(3, '0')}`,
      ownerUserId: 'owner-a',
      name: `Space ${index}`,
      createdAt,
      updatedAt: createdAt,
    }));

    const listForOwnerPage = vi.fn(() =>
      Promise.resolve({
        rows,
        next: { createdAt, id: 'space-099' },
      }),
    );

    const resolver = new KnowledgeToolRuntimeResolver(
      bindingResolver({ listForOwnerPage }),
    );

    const page = await resolver.listForOwnerPage('owner-a');

    expect(listForOwnerPage).toHaveBeenCalledWith('owner-a', 100, undefined);
    expect(page.spaces).toHaveLength(100);
    expect(page.nextCursor).toEqual({
      createdAt,
      id: 'space-099',
    });
  });

  it('creates a live adapter from an existing trusted binding', () => {
    const resolver = new KnowledgeToolRuntimeResolver(bindingResolver());

    const adapter = resolver.createAdapter(binding);

    expect(adapter).toBeInstanceOf(KnowledgeFilesystemAdapter);
  });

  it('propagates binding errors without exposing a provisioning path', async () => {
    const error = new Error('binding failed');
    const resolveBindingForOwnerById = vi.fn(() => Promise.reject(error));
    const provisionForOwner = vi.fn();

    const spaces = {
      ...bindingResolver({ resolveBindingForOwnerById }),
      provisionForOwner,
    };

    const resolver = new KnowledgeToolRuntimeResolver(spaces);

    await expect(
      resolver.resolveBindingForOwnerById('owner-a', binding.id),
    ).rejects.toBe(error);
    expect(resolveBindingForOwnerById).toHaveBeenCalledOnce();
    expect(provisionForOwner).not.toHaveBeenCalled();
    expect(Object.getOwnPropertyNames(Object.getPrototypeOf(resolver))).toEqual(
      [
        'constructor',
        'resolveBindingForOwnerById',
        'listForOwnerPage',
        'createAdapter',
      ],
    );
  });
});
