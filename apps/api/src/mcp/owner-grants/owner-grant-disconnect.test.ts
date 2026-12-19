import { vi } from 'vitest';

import { grantSecret } from '../../testing/mcp-grant-fixtures';
import {
  disconnectOwnerGrant,
  type OwnerGrantDisconnectDeps,
} from './owner-grant-disconnect';

function deps(
  removed: Awaited<ReturnType<OwnerGrantDisconnectDeps['grants']['remove']>>,
) {
  const resolve = vi.fn<OwnerGrantDisconnectDeps['resolve']>(() =>
    Promise.reject(new Error('no network in this test')),
  );

  const value = {
    grants: { remove: vi.fn(() => Promise.resolve(removed)) },
    registrations: { find: vi.fn(() => Promise.resolve(undefined)) },
    clients: [],
    privateHosts: [],
    resolve,
    protect: vi.fn<(value: string) => void>(),
  } satisfies OwnerGrantDisconnectDeps;

  return value;
}

describe('disconnectOwnerGrant', () => {
  it('finds nothing and sends no request for an id the owner does not hold', async () => {
    const test = deps({ deleted: false });

    await expect(
      disconnectOwnerGrant(test, 'owner-b', 'grant-of-a'),
    ).resolves.toBeUndefined();
    expect(test.grants.remove).toHaveBeenCalledWith('owner-b', 'grant-of-a');
    expect(test.resolve).not.toHaveBeenCalled();
  });

  it('attempts no revocation when the key that encrypted the grant is gone', async () => {
    const test = deps({ deleted: true });

    await expect(disconnectOwnerGrant(test, 'owner', 'id')).resolves.toEqual({
      revocation: 'not_attempted',
    });
    expect(test.resolve).not.toHaveBeenCalled();
  });

  it('attempts no revocation for a grant without a refresh token', async () => {
    const { refreshToken: _unused, ...withoutRefresh } = grantSecret();
    const test = deps({ deleted: true, grant: withoutRefresh });

    await expect(disconnectOwnerGrant(test, 'owner', 'id')).resolves.toEqual({
      revocation: 'not_attempted',
    });
    expect(test.resolve).not.toHaveBeenCalled();
  });

  it('protects the token, revokes through the owner source after the delete, and reports a failed discovery as failed', async () => {
    const test = deps({ deleted: true, grant: grantSecret() });

    await expect(disconnectOwnerGrant(test, 'owner', 'id')).resolves.toEqual({
      revocation: 'failed',
    });
    expect(test.protect).toHaveBeenCalledWith(grantSecret().refreshToken);
    // The first request names the issuer's host, never the MCP server's.
    expect(test.resolve).toHaveBeenCalledWith('auth.example');
    expect(test.resolve).not.toHaveBeenCalledWith('mcp.example');
  });
});
