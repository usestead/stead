import {
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

import type {
  OwnerGrantSummary,
  OwnerServerSaved,
} from '../credential-store/mcp-grants';
import type { McpOwnerServerRow } from '../db/schema';
import type { SaveOwnerMcpServerRequest } from './dto/owner-mcp-server.dto';
import {
  OwnerMcpServersController,
  type OwnerServerRouteDeps,
} from './owner-mcp-servers.controller';

const ROW: McpOwnerServerRow = {
  id: 'server-1',
  ownerUserId: 'owner-a',
  name: 'docs',
  url: 'https://a.example/mcp',
  authMode: 'header',
  headerName: 'X-Api-Key',
  headerCredentialId: 'header-1',
  resource: null,
  issuer: null,
  createdAt: new Date(0),
  updatedAt: new Date(0),
};

const BODY = {
  name: 'docs',
  url: 'https://a.example/mcp',
  mode: 'header',
  header: { name: 'X-Api-Key', value: 'v-1' },
} satisfies SaveOwnerMcpServerRequest;

function setup(
  result: OwnerServerSaved = { row: ROW },
  deleted = true,
  grants: ReadonlyArray<OwnerGrantSummary> = [],
) {
  const servers = {
    list: vi.fn(() => Promise.resolve([ROW])),
    create: vi.fn(() => Promise.resolve(result)),
    update: vi.fn(() => Promise.resolve(result)),
    delete: vi.fn(() => Promise.resolve(deleted)),
  };

  const deps: OwnerServerRouteDeps = {
    servers,
    grants: { list: () => Promise.resolve(grants) },
    operatorServerIds: () => ['web'],
    protect: vi.fn(),
  };

  return { controller: new OwnerMcpServersController(deps), servers, deps };
}

/** The body of a 422, which names only the closed reason. */
async function refusalOf(work: Promise<unknown>): Promise<string | object> {
  try {
    await work;
  } catch (error) {
    if (error instanceof UnprocessableEntityException) {
      return error.getResponse();
    }

    throw error;
  }

  throw new Error('the call did not reject');
}

describe('OwnerMcpServersController', () => {
  it('returns the header name and that a value is set, never the value', async () => {
    const test = setup();
    const saved = await test.controller.create('owner-a', BODY);

    expect(saved).toStrictEqual({
      id: 'server-1',
      name: 'docs',
      url: 'https://a.example/mcp',
      mode: 'header',
      header: { name: 'X-Api-Key', valueSet: true },
      state: null,
    });
    expect(test.servers.create).toHaveBeenCalledWith('owner-a', {
      name: 'docs',
      url: 'https://a.example/mcp',
      mode: 'header',
      header: { name: 'X-Api-Key', value: 'v-1' },
    });
    expect(test.deps.protect).toHaveBeenCalledWith('v-1');
  });

  it('shows a purged value as not set, and no header for another mode', async () => {
    const test = setup();

    test.servers.list.mockResolvedValue([
      { ...ROW, headerCredentialId: null },
      {
        ...ROW,
        id: 'server-2',
        authMode: 'none',
        headerName: null,
        headerCredentialId: null,
      },
    ]);

    await expect(test.controller.list('owner-a')).resolves.toMatchObject({
      servers: [
        { id: 'server-1', header: { name: 'X-Api-Key', valueSet: false } },
        { id: 'server-2', header: null },
      ],
    });
  });

  it('shows the state of the grant that an `oauth` declaration logged in with', async () => {
    const key = {
      resource: 'https://a.example/mcp',
      issuer: 'https://auth.example',
    };

    const oauth = {
      ...ROW,
      authMode: 'oauth',
      headerName: null,
      headerCredentialId: null,
      ...key,
    } satisfies McpOwnerServerRow;

    const test = setup({ row: oauth }, true, [
      { id: 'grant-1', ...key, state: 'active', expiresAt: null },
    ]);

    test.servers.list.mockResolvedValue([
      oauth,
      { ...oauth, id: 'server-2', resource: null, issuer: null },
    ]);

    await expect(test.controller.list('owner-a')).resolves.toMatchObject({
      servers: [{ state: 'active' }, { state: 'not stored' }],
    });
    await expect(
      test.controller.create('owner-a', {
        name: 'docs',
        url: oauth.url,
        mode: 'oauth',
      }),
    ).resolves.toMatchObject({ state: 'active' });
  });

  it('refuses a declaration before the store sees it', async () => {
    const test = setup();

    await expect(
      refusalOf(
        test.controller.create('owner-a', {
          ...BODY,
          url: 'http://a.example/mcp',
        }),
      ),
    ).resolves.toEqual({ reason: 'invalid_url' });
    expect(test.servers.create).not.toHaveBeenCalled();
  });

  it('answers a closed failure of the store with its reason', async () => {
    const test = setup({ failure: 'name_taken' });

    await expect(
      refusalOf(test.controller.create('owner-a', BODY)),
    ).resolves.toEqual({ reason: 'name_taken' });
    expect(test.deps.protect).not.toHaveBeenCalled();
  });

  it('answers a declaration of another owner as not found', async () => {
    const test = setup({ failure: 'not_found' });

    await expect(
      test.controller.update('owner-a', 'server-1', {
        ...BODY,
        header: { name: 'X-Api-Key' },
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(test.servers.update).toHaveBeenCalledWith('owner-a', 'server-1', {
      name: 'docs',
      url: 'https://a.example/mcp',
      mode: 'header',
      header: { name: 'X-Api-Key' },
    });
    expect(test.deps.protect).not.toHaveBeenCalled();
  });

  it('deletes, or answers an unknown id as not found', async () => {
    await expect(
      setup().controller.delete('owner-a', 'server-1'),
    ).resolves.toBeUndefined();
    await expect(
      setup(undefined, false).controller.delete('owner-a', 'server-1'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
