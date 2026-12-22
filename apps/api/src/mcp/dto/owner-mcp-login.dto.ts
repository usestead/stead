import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

import type { OwnerConnectOffer } from '../owner-logins/owner-login';

/** The callback limit of design D6: one value is never longer than the callback URL. */
const CALLBACK_FIELD_LIMIT = 8192;

/**
 * Connect for one Workspace entry of a Chat. The request names the Chat and
 * the server only: the Machine and the root come from the Chat row.
 */
export class ConnectOwnerMcpServerRequest {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  chatId!: string;

  @ApiProperty({
    description: 'The name of the Workspace MCP server.',
    minLength: 1,
    maxLength: 56,
  })
  @IsString()
  @MinLength(1)
  @MaxLength(56)
  server!: string;
}

export class OwnerMcpScopeOffer {
  @ApiProperty({
    description: 'The scope that the authorization URL requests.',
  })
  requested!: string;

  @ApiProperty({
    description:
      'The tokens of that scope that only the last insufficient_scope challenge added, space separated; empty when none.',
  })
  added!: string;
}

/**
 * The authorization URL of an owner login with what the owner checks before
 * opening it. The URL holds the `state` of the login, so it goes only to the
 * owner who asked.
 */
export class OwnerMcpConnectResponse {
  @ApiProperty()
  authorizationUrl!: string;

  @ApiProperty()
  serverName!: string;

  @ApiProperty({ description: 'The origin that receives the token.' })
  resourceOrigin!: string;

  @ApiProperty({ description: 'The host of the authorization server.' })
  issuerHost!: string;

  @ApiPropertyOptional({ type: OwnerMcpScopeOffer })
  scope?: OwnerMcpScopeOffer;
}

/** What the callback page sends for an `o.` state. The owner comes from the session. */
export class CompleteOwnerMcpLoginRequest {
  @ApiProperty({ minLength: 1, maxLength: CALLBACK_FIELD_LIMIT })
  @IsString()
  @MinLength(1)
  @MaxLength(CALLBACK_FIELD_LIMIT)
  code!: string;

  @ApiProperty({ minLength: 1, maxLength: CALLBACK_FIELD_LIMIT })
  @IsString()
  @MinLength(1)
  @MaxLength(CALLBACK_FIELD_LIMIT)
  state!: string;

  @ApiPropertyOptional({ minLength: 1, maxLength: CALLBACK_FIELD_LIMIT })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(CALLBACK_FIELD_LIMIT)
  iss?: string;

  @ApiPropertyOptional({
    description: 'The issuer segment of the callback path.',
    pattern: '^[\\w-]{43}$',
  })
  @IsOptional()
  @Matches(/^[\w-]{43}$/u)
  segment?: string;
}

export class CompleteOwnerMcpLoginResponse {
  @ApiProperty()
  serverName!: string;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'The Chat a Workspace login started from, for a link back.',
  })
  chatId!: string | null;
}

export class OwnerMcpLoginFailure {
  @ApiProperty({ description: 'The closed reason of the failure.' })
  reason!: string;
}

/** Egress allowlist: the fields above, nothing else. */
export function toOwnerMcpConnectResponse(
  offer: OwnerConnectOffer,
): OwnerMcpConnectResponse {
  return {
    authorizationUrl: offer.authorizationUrl,
    serverName: offer.serverName,
    resourceOrigin: offer.resourceOrigin,
    issuerHost: offer.issuerHost,
    ...(offer.scope !== undefined && {
      scope: { requested: offer.scope.requested, added: offer.scope.added },
    }),
  };
}
