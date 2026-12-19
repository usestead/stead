import { NotFoundException } from '@nestjs/common';
import { vi } from 'vitest';

import { OwnerMcpGrantsController } from './owner-mcp-grants.controller';
import type { OwnerGrantDisconnectDeps } from './owner-grants/owner-grant-disconnect';

function setup(removed: { deleted: boolean }) {
  const list = vi.fn(() =>
    Promise.resolve([
      {
        id: 'g1',
        resource: 'https://mcp.example/mcp',
        issuer: 'https://auth.example',
        state: 'needs login' as const,
        expiresAt: new Date('2030-01-01T00:00:00Z'),
      },
    ]),
  );

  const remove = vi.fn(() =>
    Promise.resolve(
      removed.deleted
        ? { deleted: true as const }
        : { deleted: false as const },
    ),
  );

  const deps: OwnerGrantDisconnectDeps = {
    grants: { remove },
    registrations: { find: () => Promise.resolve(undefined) },
    clients: [],
    privateHosts: [],
    resolve: () => Promise.reject(new Error('no network')),
    protect: () => undefined,
  };

  return {
    list,
    remove,
    controller: new OwnerMcpGrantsController({ list }, deps),
  };
}

describe('OwnerMcpGrantsController', () => {
  it('lists the grants of the session owner as an allowlisted response', async () => {
    const test = setup({ deleted: false });

    await expect(test.controller.list('owner-a')).resolves.toEqual({
      grants: [
        {
          id: 'g1',
          resource: 'https://mcp.example/mcp',
          issuer: 'https://auth.example',
          state: 'needs login',
          expiresAt: '2030-01-01T00:00:00.000Z',
        },
      ],
    });
    expect(test.list).toHaveBeenCalledWith('owner-a');
  });

  it('answers an id the owner does not hold as not found', async () => {
    const test = setup({ deleted: false });

    await expect(test.controller.disconnect('owner-b', 'g1')).rejects.toThrow(
      NotFoundException,
    );
    expect(test.remove).toHaveBeenCalledWith('owner-b', 'g1');
  });

  it('reports the revocation of a deleted grant', async () => {
    const test = setup({ deleted: true });

    await expect(test.controller.disconnect('owner-a', 'g1')).resolves.toEqual({
      revocation: 'not_attempted',
    });
  });
});
