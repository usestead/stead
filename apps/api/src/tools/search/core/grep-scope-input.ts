import { isString, type UnknownRecord } from '@workspace/runtime-safety';

import { GREP_SCOPES_FIELD } from '../../permissions/declared-fields';

/**
 * The scope strings a call admits: submitted `scopes`, or the Workspace root
 * when `scopes` is omitted and a Workspace is entered.
 */
export function grepScopeStrings(
  args: UnknownRecord,
  root: string | undefined,
): ReadonlyArray<string> | undefined {
  const submitted = args[GREP_SCOPES_FIELD];

  if (Array.isArray(submitted) && submitted.every(isString)) return submitted;

  // The root names a directory, so its prefix carries the separator a
  // directory clause is written with.
  return root === undefined
    ? undefined
    : [root.endsWith('/') ? root : `${root}/`];
}
