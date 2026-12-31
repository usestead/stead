import { ApiProperty } from '@nestjs/swagger';

/** Where a command comes from. */
const CHAT_COMMAND_ORIGINS = ['built-in'] as const;

export class ChatCommandResponse {
  @ApiProperty({ description: 'The name after the slash.' })
  name!: string;

  @ApiProperty({ description: 'What the command takes, as in `[title]`.' })
  argument!: string;

  @ApiProperty()
  description!: string;

  @ApiProperty({ enum: CHAT_COMMAND_ORIGINS })
  origin!: (typeof CHAT_COMMAND_ORIGINS)[number];
}

export class ChatCommandCollectionResponse {
  @ApiProperty({ type: () => [ChatCommandResponse] })
  items!: Array<ChatCommandResponse>;
}
