import { ApiProperty } from '@nestjs/swagger';

import type { OwnerGrantSummary } from '../../credential-store/mcp-grants';
import type { OwnerRevocation } from '../owner-grants/owner-grant-disconnect';

/** One MCP grant of the caller: no token, no payload, and no owner id. */
export class OwnerMcpGrantResponse {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ description: 'The canonical resource of the MCP server.' })
  resource!: string;

  @ApiProperty({ description: 'The exact issuer of the authorization server.' })
  issuer!: string;

  @ApiProperty({ enum: ['active', 'needs login', 'key missing'] })
  state!: OwnerGrantSummary['state'];

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  expiresAt!: string | null;
}

export class OwnerMcpGrantListResponse {
  @ApiProperty({ type: [OwnerMcpGrantResponse] })
  grants!: Array<OwnerMcpGrantResponse>;
}

export class OwnerMcpGrantDisconnectResponse {
  @ApiProperty({
    enum: ['confirmed', 'failed', 'not_listed', 'not_attempted'],
    description:
      'Whether the issuer confirmed the revocation of the refresh token. The grant is deleted in every case.',
  })
  revocation!: OwnerRevocation;
}

/** Egress allowlist: the fields above, nothing else. */
export function toOwnerMcpGrantResponse(
  grant: OwnerGrantSummary,
): OwnerMcpGrantResponse {
  return {
    id: grant.id,
    resource: grant.resource,
    issuer: grant.issuer,
    state: grant.state,
    expiresAt: grant.expiresAt?.toISOString() ?? null,
  };
}
