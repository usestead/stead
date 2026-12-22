import type { McpOwnerServerRow } from '../db/schema';

/** An `oauth` declaration of `owner-a` that never logged in. */
export function declaredServerRow(
  overrides: Partial<McpOwnerServerRow> = {},
): McpOwnerServerRow {
  return {
    id: 'server-1',
    ownerUserId: 'owner-a',
    name: 'docs',
    url: 'https://mcp.example/mcp',
    authMode: 'oauth',
    headerName: null,
    headerCredentialId: null,
    resource: null,
    issuer: null,
    createdAt: new Date(0),
    updatedAt: new Date(0),
    ...overrides,
  };
}
