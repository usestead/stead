import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, IsUUID } from 'class-validator';
import { type UnknownRecord } from '@workspace/runtime-safety';

export class MessageParamsDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  chatId!: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  messageId!: string;
}

export class ToolCallParamsDto extends MessageParamsDto {
  @ApiProperty()
  @IsString()
  toolCallId!: string;
}

export class ToolCallBodyQueryDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'The Run that the history names for the reply. Leave it out when the ' +
      'history names none.',
  })
  @IsOptional()
  @IsUUID()
  runId?: string;
}

/** Any JSON value: a tool stores what it received and returned. */
const ANY_JSON = {
  oneOf: [
    { type: 'string' },
    { type: 'number' },
    { type: 'boolean' },
    { type: 'array', items: {} },
    { type: 'object', additionalProperties: true, nullable: true },
  ],
};

export class ToolCallBodyResponse {
  @ApiPropertyOptional({
    ...ANY_JSON,
    description: 'The arguments of the call, as stored.',
  })
  input?: unknown;

  @ApiPropertyOptional({
    ...ANY_JSON,
    description: 'The result of the call, as stored.',
  })
  output?: unknown;

  @ApiPropertyOptional({ type: String })
  errorText?: string;
}

export class MessageContextItemsResponse {
  @ApiProperty({
    type: 'array',
    items: { type: 'object', additionalProperties: true },
    description:
      'The context items of the message in stored order, each with the exact ' +
      'text that the model received.',
  })
  items!: Array<UnknownRecord>;
}
