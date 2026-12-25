import { resolveEffectivePermissionMode } from './effective-permission-mode';

describe('resolveEffectivePermissionMode', () => {
  it.each([
    ['bypass', ['default', 'bypass'], 'bypass'],
    ['bypass', ['default'], 'default'],
    ['default', ['default', 'bypass'], 'default'],
    ['default', ['default'], 'default'],
  ] as const)(
    'resolves accepted %s with worker modes %j to %s',
    (accepted, workerModes, expected) => {
      expect(resolveEffectivePermissionMode(accepted, workerModes)).toBe(
        expected,
      );
    },
  );

  it('Read-only stays read-only on a process that does not enable it', () => {
    expect(resolveEffectivePermissionMode('read-only', ['default'])).toBe(
      'read-only',
    );
  });

  it('Withdrawing read-only does not widen a queued Run', () => {
    // The Run was accepted while the operator enabled `read-only`; the worker
    // restarted with a list that no longer holds it.
    expect(
      resolveEffectivePermissionMode('read-only', ['default', 'bypass']),
    ).toBe('read-only');
  });
});
