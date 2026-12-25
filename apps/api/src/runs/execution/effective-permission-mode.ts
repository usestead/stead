import type { PermissionMode } from '../../db/schema/permission-mode';

/**
 * Resolve the permission mode accepted on a Run against the modes available
 * to the worker. Kept standalone so the worker's frozen mode decision can be
 * unit-tested without constructing the full execution service.
 *
 * `read-only` never downgrades: a process that has withdrawn it from
 * `tools.permissionModes` would widen a queued Run if it resolved `default`,
 * and all processes run one release, so every worker knows the mode. The
 * enabled list gates acceptance at the API, not execution.
 */
export function resolveEffectivePermissionMode(
  accepted: PermissionMode,
  workerModes: ReadonlyArray<PermissionMode>,
): PermissionMode {
  if (accepted === 'read-only') return 'read-only';

  return accepted === 'bypass' && workerModes.includes('bypass')
    ? 'bypass'
    : 'default';
}
