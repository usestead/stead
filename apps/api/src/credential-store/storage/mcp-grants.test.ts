import { describe, expect, it, vi } from 'vitest';

import { parseCredentialKeys } from '../credential-keys';
import { canonicalGrantKey } from './mcp-grant-key';
import { openMcpGrant, type McpGrantSecret } from './credential-cipher';
import { McpGrants, type McpGrantFence } from './mcp-grants';
import type {
  StoredCredentialRepository,
  StoredCredentialRow,
} from './stored-credential.repository';

/** The fence of a login that found no grant. */
const ABSENT: McpGrantFence = null;

const KEY_A = Buffer.alloc(32, 1).toString('base64');
const KEY_B = Buffer.alloc(32, 2).toString('base64');

const grant: McpGrantSecret = {
  accessToken: 'access-1',
  refreshToken: 'refresh-1',
  tokenType: 'Bearer',
  resource: 'https://Mcp.example:443/mcp',
  issuer: 'https://auth.example/',
  tokenEndpoint: 'https://auth.example/token',
  clientId: 'client-1',
  tokenEndpointAuthMethod: 'none',
};

type Repository = Pick<
  StoredCredentialRepository,
  | 'findInstallationGrant'
  | 'listInstallationGrants'
  | 'insertInstallationGrant'
  | 'replaceGrant'
  | 'deleteById'
>;

/** A one-row table with the version and uniqueness rules the grants rely on. */
function memoryRepository(options: { loseRaces?: number } = {}) {
  let row: StoredCredentialRow | undefined;
  let races = options.loseRaces ?? 0;
  const calls: Array<string> = [];

  const repository: Repository = {
    findInstallationGrant: (key) => {
      calls.push('find');

      return Promise.resolve(
        row?.resource === key.resource && row.issuer === key.issuer
          ? row
          : undefined,
      );
    },
    listInstallationGrants: () =>
      Promise.resolve(row === undefined ? [] : [row]),
    insertInstallationGrant: (input) => {
      calls.push('insert');

      if (row !== undefined || races > 0) {
        races = Math.max(0, races - 1);

        return Promise.reject(
          Object.assign(new Error('duplicate'), { code: '23505' }),
        );
      }

      row = {
        ...baseRow,
        id: input.id,
        resource: input.resource,
        issuer: input.issuer,
        keyId: input.keyId,
        payloadFormat: input.payloadFormat,
        payload: input.payload,
        expiresAt: input.expiresAt,
        grantGeneration: 1,
      };

      return Promise.resolve(row);
    },
    replaceGrant: (input) => {
      calls.push('replace');

      if (row === undefined || row.version !== input.expectedVersion) {
        return Promise.resolve(undefined);
      }

      row = {
        ...row,
        keyId: input.keyId,
        payload: input.payload,
        expiresAt: input.expiresAt,
        status: 'active',
        version: row.version + 1,
        grantGeneration: (row.grantGeneration ?? 0) + 1,
      };

      return Promise.resolve(row);
    },
    deleteById: (input) => {
      calls.push('delete');
      const hit = row?.id === input.id && row.version === input.expectedVersion;

      if (hit) row = undefined;

      return Promise.resolve(hit);
    },
  };

  return {
    repository,
    calls,
    current: () => row,
    setRow: (next: StoredCredentialRow) => (row = next),
  };
}

const baseRow: StoredCredentialRow = {
  id: '',
  ownerUserId: null,
  name: null,
  service: 'mcp',
  kind: 'oauth',
  status: 'active',
  version: 1,
  keyId: '',
  payloadFormat: 1,
  payload: Buffer.alloc(0),
  expiresAt: null,
  accountLabel: null,
  resource: null,
  issuer: null,
  grantGeneration: 1,
  refreshOwner: null,
  refreshLeaseUntil: null,
  exchangeVersion: null,
  exchangeStartedAt: null,
  createdAt: new Date(0),
  updatedAt: new Date(0),
};

function setup(keys = [KEY_A], options: { loseRaces?: number } = {}) {
  const memory = memoryRepository(options);
  const ring = parseCredentialKeys(keys);

  const grants = new McpGrants(memory.repository, ring);

  return { ...memory, grants, ring };
}

describe('McpGrants', () => {
  it('stores a grant under the canonical key and seals the exact strings', async () => {
    const { grants, current, ring } = setup();

    await grants.save(grant, null, ABSENT);

    const row = current();
    expect(row).toMatchObject(canonicalGrantKey(grant));
    expect(row?.resource).toBe('https://mcp.example/mcp');
    expect(row && openMcpGrant(ring, row, row)).toEqual(grant);
  });

  it('reads the challenge scope of the stored grant, and none without one', async () => {
    const { grants } = setup();

    await expect(grants.challengeScope(grant)).resolves.toBeUndefined();

    await grants.save({ ...grant, challengeScope: 'write' }, null, ABSENT);

    await expect(grants.challengeScope(grant)).resolves.toBe('write');
  });

  it('A login updates the existing row and changes the generation', async () => {
    const { grants, current } = setup();

    await grants.save(grant, null, ABSENT);
    const first = current();

    await grants.save(
      { ...grant, accessToken: 'access-2' },
      new Date(5),
      await grants.fence(grant),
    );
    const second = current();

    expect(second?.id).toBe(first?.id);
    expect(second?.version).toBe((first?.version ?? 0) + 1);
    expect(second?.grantGeneration).toBe((first?.grantGeneration ?? 0) + 1);
    expect(second?.expiresAt).toEqual(new Date(5));
  });

  it('A second spelling of the resource is the same grant', async () => {
    const { grants, calls } = setup();

    await grants.save(grant, null, ABSENT);
    await grants.save(
      { ...grant, resource: 'https://mcp.example/mcp' },
      null,
      await grants.fence(grant),
    );

    expect(calls.filter((call) => call === 'insert')).toHaveLength(1);
  });

  it('A second spelling of the issuer is another grant', async () => {
    const { grants, calls, current } = setup();

    await grants.save(grant, null, ABSENT);
    calls.length = 0;

    // The one-row fake refuses a second row; the save must try to insert
    // one under its own key, never replace the first grant.
    await grants
      .save({ ...grant, issuer: 'https://auth.example' }, null, ABSENT)
      .catch(() => undefined);

    expect(calls.slice(0, 2)).toStrictEqual(['find', 'insert']);
    expect(calls).not.toContain('replace');
    expect(current()?.issuer).toBe('https://auth.example/');
  });

  it('reads again after a lost insert race', async () => {
    const { grants, calls } = setup([KEY_A], { loseRaces: 1 });

    expect(await grants.save(grant, null, ABSENT)).toBeDefined();
    expect(calls.filter((call) => call === 'insert')).toHaveLength(2);
  });

  it('gives up after three lost writes', async () => {
    const { grants } = setup([KEY_A], { loseRaces: 5 });

    expect(await grants.save(grant, null, ABSENT)).toBeUndefined();
  });

  it('reports a replace that lost the version rule as a retry', async () => {
    const { grants, repository, setRow, current } = setup();

    await grants.save(grant, null, ABSENT);
    const stored = current();

    const replaceGrant = vi
      .spyOn(repository, 'replaceGrant')
      .mockResolvedValue(undefined);

    if (stored) setRow(stored);

    expect(
      await grants.save(grant, null, await grants.fence(grant)),
    ).toBeUndefined();
    expect(replaceGrant).toHaveBeenCalledTimes(3);
  });

  it('summarizes a grant without opening it, and flags a missing key', async () => {
    const { grants, setRow, current } = setup();
    await grants.save(grant, null, ABSENT);

    expect(await grants.summary(grant)).toMatchObject({
      status: 'active',
      keyConfigured: true,
      issuer: 'https://auth.example/',
    });

    const row = current();

    if (row) setRow({ ...row, keyId: 'removed', status: 'needs_login' });

    expect(await grants.summary(grant)).toMatchObject({
      status: 'needs_login',
      keyConfigured: false,
    });

    expect(await grants.list()).toHaveLength(1);
    expect(
      await grants.summary({
        resource: 'https://other.example/',
        issuer: grant.issuer,
      }),
    ).toBeUndefined();
  });

  it('remove returns the grant to revoke', async () => {
    const { grants, current } = setup();
    await grants.save(grant, null, ABSENT);

    expect(await grants.remove(grant)).toEqual({ deleted: true, grant });
    expect(current()).toBeUndefined();
    expect(await grants.remove(grant)).toEqual({ deleted: false });
  });

  it('MCP disconnect after a lost key deletes the row and returns no grant', async () => {
    const { grants, current, setRow } = setup();
    await grants.save(grant, null, ABSENT);
    const row = current();

    if (row) setRow({ ...row, keyId: 'removed' });

    expect(await grants.remove(grant)).toEqual({ deleted: true });
    expect(current()).toBeUndefined();
  });

  it('opens nothing with another key, and rethrows nothing from the ring', async () => {
    const { grants, repository } = setup();
    await grants.save(grant, null, ABSENT);

    const other = new McpGrants(repository, parseCredentialKeys([KEY_B]));

    expect(await other.remove(grant)).toEqual({ deleted: true });
  });

  it('reads again and deletes the row a refresh replaced after it was read', async () => {
    const { grants, repository } = setup();
    await grants.save(grant, null, ABSENT);

    const deleteById = vi
      .spyOn(repository, 'deleteById')
      .mockImplementationOnce(async () => {
        await grants.save(
          { ...grant, accessToken: 'access-2' },
          null,
          await grants.fence(grant),
        );

        return false;
      });

    const removed = await grants.remove(grant);

    expect(removed).toMatchObject({
      deleted: true,
      grant: { accessToken: 'access-2' },
    });
    expect(deleteById).toHaveBeenCalledTimes(2);
    expect(await grants.summary(grant)).toBeUndefined();
  });

  it('reports no deletion when every attempt loses the version race', async () => {
    const { grants, repository } = setup();
    await grants.save(grant, null, ABSENT);

    const deleteById = vi
      .spyOn(repository, 'deleteById')
      .mockResolvedValue(false);

    expect(await grants.remove(grant)).toEqual({ deleted: false });
    expect(deleteById).toHaveBeenCalledTimes(3);
  });

  it('reports no deletion when the row is gone on the second read', async () => {
    const { grants, repository } = setup();
    await grants.save(grant, null, ABSENT);

    vi.spyOn(repository, 'deleteById').mockImplementationOnce(async () => {
      await repository.deleteById({
        id: (await grants.summary(grant))?.id ?? '',
        expectedVersion: (await grants.summary(grant))?.version ?? 0,
      });

      return false;
    });

    expect(await grants.remove(grant)).toEqual({ deleted: false });
  });

  it('rethrows an insert error that is not a unique violation', async () => {
    const { grants, repository } = setup();
    vi.spyOn(repository, 'insertInstallationGrant').mockRejectedValue(
      new Error('down'),
    );

    await expect(grants.save(grant, null, ABSENT)).rejects.toThrow('down');
  });
});

describe('the login fence', () => {
  it('names the row and generation a login found, or none', async () => {
    const { grants, current } = setup();

    expect(await grants.fence(grant)).toBeNull();

    await grants.save(grant, null, ABSENT);

    expect(await grants.fence(grant)).toStrictEqual({
      id: current()?.id,
      generation: 1,
    });
  });

  it('refuses a completion after the grant it found was deleted, and inserts nothing', async () => {
    const { grants, current, calls } = setup();

    await grants.save(grant, null, ABSENT);
    const fence = await grants.fence(grant);
    await grants.remove(grant);
    calls.length = 0;

    expect(await grants.save(grant, null, fence)).toBeUndefined();
    expect(current()).toBeUndefined();
    expect(calls).not.toContain('insert');
  });

  it('refuses a completion when a grant appeared since it started', async () => {
    const { grants, current } = setup();

    await grants.save(grant, null, ABSENT);
    const stored = current();

    expect(
      await grants.save({ ...grant, accessToken: 'access-2' }, null, ABSENT),
    ).toBeUndefined();
    expect(current()).toStrictEqual(stored);
  });

  it('refuses a completion after another login replaced the grant', async () => {
    const { grants, current } = setup();

    await grants.save(grant, null, ABSENT);
    const fence = await grants.fence(grant);
    await grants.save({ ...grant, accessToken: 'access-2' }, null, fence);
    const replaced = current();

    expect(
      await grants.save({ ...grant, accessToken: 'access-3' }, null, fence),
    ).toBeUndefined();
    expect(current()).toStrictEqual(replaced);
  });

  it('refuses a recreated row with the same generation', async () => {
    const { grants, current, setRow } = setup();

    await grants.save(grant, null, ABSENT);
    const fence = await grants.fence(grant);
    const row = current();

    if (row) setRow({ ...row, id: 'recreated' });

    expect(await grants.save(grant, null, fence)).toBeUndefined();
  });

  it('completes after a refresh moved the version but kept the generation', async () => {
    const { grants, current, setRow } = setup();

    await grants.save(grant, null, ABSENT);
    const fence = await grants.fence(grant);
    const row = current();

    if (row) setRow({ ...row, version: row.version + 1 });

    expect(await grants.save(grant, null, fence)).toBeDefined();
    expect(current()?.grantGeneration).toBe(2);
  });
});
