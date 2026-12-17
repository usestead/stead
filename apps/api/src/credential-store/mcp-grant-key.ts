/**
 * One canonical text for a URL, used as a grant key column. The SDK forgives a
 * trailing slash in its own comparisons (`issuersMatch`), so its slash
 * handling must never reach a key. Lowercase scheme and host, no default
 * port, no fragment, and no trailing slash unless the path is only `/`. The
 * exact strings stay in the payload and are the ones sent on the wire.
 */
function canonicalUrlKey(value: string): string {
  const url = new URL(value);
  const path = url.pathname === '/' ? '/' : url.pathname.replace(/\/$/u, '');

  return `${url.origin}${path}${url.search}`;
}

export function canonicalIssuerKey(issuer: string): string {
  return canonicalUrlKey(issuer);
}

/** The `resource` and `issuer` columns of an MCP grant row. */
export function canonicalGrantKey(input: {
  readonly resource: string;
  readonly issuer: string;
}) {
  return {
    resource: canonicalUrlKey(input.resource),
    issuer: canonicalUrlKey(input.issuer),
  };
}
