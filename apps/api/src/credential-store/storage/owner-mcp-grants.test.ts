import { randomUUID } from 'node:crypto';

import { vi } from 'vitest';

import { grantRing, grantSecret } from '../../testing/mcp-grant-fixtures';
import { parseCredentialKeys } from '../credential-keys';
import { sealPayload } from './credential-cipher';
import { canonicalGrantKey } from './mcp-grant-key';
import type { OwnerGrantRepository } from './owner-grant.repository';
import { OwnerMcpGrants } from './owner-mcp-grants';
import type { StoredCredentialRow } from './stored-credential.repository';

const OWNER = 'owner-a';

function ownerGrant(
  overrides: Partial<StoredCredentialRow> = {},
): StoredCredentialRow {
  const id = overrides.id ?? randomUUID();
  const key = canonicalGrantKey(grantSecret());

  const sealed = sealPayload(
    grantRing,
    {
      id,
      ownerUserId: OWNER,
      name: null,
      service: 'mcp',
      kind: 'oauth',
      ...key,
    },
    grantSecret(),
  );

  return {
    id,
    ownerUserId: OWNER,
    name: null,
    service: 'mcp',
    kind: 'oauth',
    status: 'active',
    version: 3,
    ...sealed,
    expiresAt: new Date('2030-01-01T00:00:00Z'),
    accountLabel: null,
    ...key,
    grantGeneration: 1,
    refreshOwner: null,
    refreshLeaseUntil: null,
    exchangeVersion: null,
    exchangeStartedAt: null,
    createdAt: new Date(0),
    updatedAt: new Date(0),
    ...overrides,
  };
}

function setup(ring = grantRing) {
  const repository = {
    list: vi.fn<OwnerGrantRepository['list']>(() => Promise.resolve([])),
    find: vi.fn<OwnerGrantRepository['find']>(() => Promise.resolve(undefined)),
    delete: vi.fn<OwnerGrantRepository['delete']>(() => Promise.resolve(true)),
  };

  return { repository, grants: new OwnerMcpGrants(repository, ring) };
}

describe('OwnerMcpGrants', () => {
  it('summarizes each grant with its state and no payload', async () => {
    const test = setup();
    const active = ownerGrant({ id: 'active' });
    const needsLogin = ownerGrant({ id: 'needs', status: 'needs_login' });
    const lostKey = ownerGrant({ id: 'lost', keyId: 'removed-key' });
    test.repository.list.mockResolvedValue([active, needsLogin, lostKey]);

    const listed = await test.grants.list(OWNER);

    expect(test.repository.list).toHaveBeenCalledWith(OWNER);
    expect(listed).toEqual([
      {
        id: 'active',
        resource: 'https://mcp.example/mcp',
        issuer: 'https://auth.example',
        state: 'active',
        expiresAt: new Date('2030-01-01T00:00:00Z'),
      },
      expect.objectContaining({ id: 'needs', state: 'needs login' }),
      expect.objectContaining({ id: 'lost', state: 'key missing' }),
    ]);
    expect(JSON.stringify(listed)).not.toContain('refresh-token');
  });

  it('finds nothing to remove for an id the owner does not hold', async () => {
    const test = setup();

    await expect(test.grants.remove(OWNER, 'other')).resolves.toEqual({
      deleted: false,
    });
    expect(test.repository.find).toHaveBeenCalledWith(OWNER, 'other');
    expect(test.repository.delete).not.toHaveBeenCalled();
  });

  it('deletes at the version it read and returns the grant it opened', async () => {
    const test = setup();
    const row = ownerGrant();
    test.repository.find.mockResolvedValue(row);

    await expect(test.grants.remove(OWNER, row.id)).resolves.toEqual({
      deleted: true,
      grant: grantSecret(),
    });
    expect(test.repository.delete).toHaveBeenCalledWith(OWNER, {
      id: row.id,
      expectedVersion: 3,
    });
  });

  it('deletes a grant whose key is gone without returning it', async () => {
    const test = setup(
      parseCredentialKeys([Buffer.alloc(32, 9).toString('base64')]),
    );

    test.repository.find.mockResolvedValue(ownerGrant());

    await expect(test.grants.remove(OWNER, 'id')).resolves.toEqual({
      deleted: true,
    });
  });

  it('reads again when a refresh moved the version, and stops after three attempts', async () => {
    const test = setup();
    test.repository.find.mockResolvedValue(ownerGrant());
    test.repository.delete.mockResolvedValue(false);

    await expect(test.grants.remove(OWNER, 'id')).resolves.toEqual({
      deleted: false,
    });
    expect(test.repository.find).toHaveBeenCalledTimes(3);
    expect(test.repository.delete).toHaveBeenCalledTimes(3);
  });
});
