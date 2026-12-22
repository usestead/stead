import { ApiProperty } from '@nestjs/swagger';

import type { OwnerGrantSummary } from '../../credential-store/mcp-grants';
import type { McpGrantBindingRow } from '../../db/schema';
import {
  GRANT_CONNECTION_STATES,
  grantConnectionState,
  type GrantConnectionState,
} from '../owner-grants/grant-connection-state';

/** One approval of a Workspace entry, with the state of the grant it uses. */
export class OwnerMcpBindingResponse {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ description: 'The name of the Workspace MCP server.' })
  serverName!: string;

  @ApiProperty({ description: 'The Machine of the Workspace root.' })
  machine!: string;

  @ApiProperty({ description: 'The Workspace root on that Machine.' })
  rootPath!: string;

  @ApiProperty({ description: 'The canonical resource of the grant.' })
  resource!: string;

  @ApiProperty({ description: 'The exact issuer of the grant.' })
  issuer!: string;

  @ApiProperty({ enum: GRANT_CONNECTION_STATES })
  state!: GrantConnectionState;
}

export class OwnerMcpBindingListResponse {
  @ApiProperty({ type: [OwnerMcpBindingResponse] })
  bindings!: Array<OwnerMcpBindingResponse>;
}

/** Egress allowlist: the fields above, nothing else; the digest stays inside. */
export function toOwnerMcpBindingResponse(
  row: McpGrantBindingRow,
  grants: ReadonlyArray<OwnerGrantSummary>,
): OwnerMcpBindingResponse {
  return {
    id: row.id,
    serverName: row.serverName,
    machine: row.machine,
    rootPath: row.rootPath,
    resource: row.resource,
    issuer: row.issuer,
    state: grantConnectionState(grants, row),
  };
}
