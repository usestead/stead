/**
 * Per-Run permission modes (openspec/changes/run-permission-modes).
 * `read-only` caps the operator policy for one send and never widens it.
 * `auto` is deferred to #999.
 */
export const PERMISSION_MODES = ['default', 'bypass', 'read-only'] as const;

export type PermissionMode = (typeof PERMISSION_MODES)[number];

/** The modes by authority, from lowest to highest (chat-messaging). */
export const PERMISSION_MODES_BY_AUTHORITY = [
  'read-only',
  'default',
  'bypass',
] as const satisfies ReadonlyArray<PermissionMode>;
