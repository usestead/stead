import type { OwnerGrantSummary } from '../../credential-store/mcp-grants';

/** The states Settings shows for a declaration or a binding, as `credential:status` names them. */
export const GRANT_CONNECTION_STATES = [
  'active',
  'needs login',
  'not stored',
] as const;

export type GrantConnectionState = (typeof GRANT_CONNECTION_STATES)[number];

/**
 * The state of the owner grant that a recorded key names, with no request to
 * the server. A key of `null` parts was never recorded, so nothing is stored.
 * A grant whose Credential key is gone needs a login, because only a new
 * login replaces it.
 */
export function grantConnectionState(
  grants: ReadonlyArray<OwnerGrantSummary>,
  key: { readonly resource: string | null; readonly issuer: string | null },
): GrantConnectionState {
  const grant = grants.find(
    ({ resource, issuer }) =>
      resource === key.resource && issuer === key.issuer,
  );

  if (grant === undefined) return 'not stored';

  return grant.state === 'active' ? 'active' : 'needs login';
}
