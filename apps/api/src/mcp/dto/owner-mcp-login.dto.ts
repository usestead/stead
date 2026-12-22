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
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Shown before the URL when the issuer has another registrable domain than the resource: `Login is handled by <issuer host>, not <resource host>`.',
  })
  warning!: string | null;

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
    warning: offer.warning ?? null,
    authorizationUrl: offer.authorizationUrl,
    serverName: offer.serverName,
    resourceOrigin: offer.resourceOrigin,
    issuerHost: offer.issuerHost,
    ...(offer.scope !== undefined && {
      scope: { requested: offer.scope.requested, added: offer.scope.added },
    }),
  };
}

/**
 * The confirmation of a standing grant for one Workspace entry of a Chat, as
 * the entry card showed it. The Machine and the root come from the Chat.
 */
export class ConfirmOwnerMcpBindingRequest {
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

  @ApiProperty({
    description:
      'The Workspace root the card was shown for. A card of another root than the Chat is bound to answers `409` with `server_changed`.',
    minLength: 1,
    maxLength: CALLBACK_FIELD_LIMIT,
  })
  @IsString()
  @MinLength(1)
  @MaxLength(CALLBACK_FIELD_LIMIT)
  root!: string;

  @ApiProperty({
    description: 'The resource of the grant the card named.',
    minLength: 1,
    maxLength: CALLBACK_FIELD_LIMIT,
  })
  @IsString()
  @MinLength(1)
  @MaxLength(CALLBACK_FIELD_LIMIT)
  resource!: string;

  @ApiProperty({
    description: 'The issuer of the grant the card named.',
    minLength: 1,
    maxLength: CALLBACK_FIELD_LIMIT,
  })
  @IsString()
  @MinLength(1)
  @MaxLength(CALLBACK_FIELD_LIMIT)
  issuer!: string;

  @ApiProperty({
    description: 'The definition digest the card showed.',
    pattern: '^[0-9a-f]{64}$',
  })
  @Matches(/^[0-9a-f]{64}$/u)
  digest!: string;

  @ApiProperty({
    description: 'The id of the Credential key of that digest.',
    minLength: 1,
    maxLength: 128,
  })
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  digestKeyId!: string;
}
