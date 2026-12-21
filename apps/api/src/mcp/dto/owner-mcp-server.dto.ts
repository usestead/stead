import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';

import type {
  McpOwnerServerAuthMode,
  McpOwnerServerRow,
} from '../../db/schema';

const AUTH_MODES: ReadonlyArray<McpOwnerServerAuthMode> = [
  'oauth',
  'none',
  'header',
];

/** The header of a `header` declaration; the value is write-only. */
export class OwnerMcpServerHeaderInput {
  @ApiProperty({
    description:
      '`Authorization` or an `X-` name, compared in any ASCII case; proxy and override names are refused.',
    minLength: 1,
    maxLength: 256,
  })
  @IsString()
  @MinLength(1)
  @MaxLength(256)
  name!: string;

  @ApiPropertyOptional({
    description:
      'The header value: required on create and when the origin or the name changes. It is never returned.',
    minLength: 1,
    maxLength: 8192,
  })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(8192)
  value?: string;
}

/**
 * One owner-declared remote server. A body with any other field, such as
 * `command`, `env`, or `authorizationServer`, is refused by the validation
 * pipe before anything is stored.
 */
export class SaveOwnerMcpServerRequest {
  @ApiProperty({
    description: 'The server id: letters, digits, `_`, and `-`, with no `__`.',
    minLength: 1,
    maxLength: 56,
    pattern: '^[A-Za-z0-9_-]+$',
  })
  @IsString()
  @MinLength(1)
  @MaxLength(56)
  @Matches(/^(?!.*__)[A-Za-z0-9_-]+$/u)
  name!: string;

  @ApiProperty({
    description: 'An `https` URL in every mode.',
    minLength: 1,
    maxLength: 2048,
  })
  @IsString()
  @MinLength(1)
  @MaxLength(2048)
  url!: string;

  @ApiProperty({ enum: AUTH_MODES })
  @IsIn(AUTH_MODES)
  mode!: McpOwnerServerAuthMode;

  @ApiPropertyOptional({ type: OwnerMcpServerHeaderInput })
  @IsOptional()
  @ValidateNested()
  @Type(() => OwnerMcpServerHeaderInput)
  header?: OwnerMcpServerHeaderInput;
}

/** The header state of a declaration: its name and whether a value is set, never the value. */
export class OwnerMcpServerHeaderResponse {
  @ApiProperty()
  name!: string;

  @ApiProperty({
    description:
      'False after the purge removed the value; the owner enters a new one.',
  })
  valueSet!: boolean;
}

export class OwnerMcpServerResponse {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  url!: string;

  @ApiProperty({ enum: AUTH_MODES })
  mode!: McpOwnerServerAuthMode;

  @ApiProperty({ type: OwnerMcpServerHeaderResponse, nullable: true })
  header!: OwnerMcpServerHeaderResponse | null;
}

export class OwnerMcpServerListResponse {
  @ApiProperty({ type: [OwnerMcpServerResponse] })
  servers!: Array<OwnerMcpServerResponse>;
}

export class OwnerMcpServerFailure {
  @ApiProperty({ description: 'The closed reason of the refusal.' })
  reason!: string;
}

/** Egress allowlist: the fields above, nothing else; the header value never leaves. */
export function toOwnerMcpServerResponse(
  row: McpOwnerServerRow,
): OwnerMcpServerResponse {
  return {
    id: row.id,
    name: row.name,
    url: row.url,
    mode: row.authMode,
    header:
      row.headerName === null
        ? null
        : { name: row.headerName, valueSet: row.headerCredentialId !== null },
  };
}
