/**
 * The canonical text of a resource, used as the grant key column. The SDK
 * forgives a trailing slash in its own comparisons (`issuersMatch`), so its
 * slash handling must never reach a key. Lowercase scheme and host, no
 * default port, no fragment, and no trailing slash unless the path is only
 * `/`. The exact resource stays in the payload and is the one sent on the
 * wire.
 */
function canonicalUrlKey(value: string): string {
  const url = new URL(value);
  const path = url.pathname === '/' ? '/' : url.pathname.replace(/\/$/u, '');

  return `${url.origin}${path}${url.search}`;
}

/**
 * The `resource` and `issuer` columns of an MCP grant row. The issuer stays
 * the exact string: RFC 8414 compares issuers exactly, so two spellings of an
 * issuer are two keys.
 */
export function canonicalGrantKey(input: {
  readonly resource: string;
  readonly issuer: string;
}) {
  return {
    resource: canonicalUrlKey(input.resource),
    issuer: input.issuer,
  };
}

/** The `resource` column form of one resource, for every grant that names it. */
export function canonicalResourceKey(resource: string): string {
  return canonicalUrlKey(resource);
}
