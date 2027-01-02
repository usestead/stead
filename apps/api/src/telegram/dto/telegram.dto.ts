import { ApiProperty } from '@nestjs/swagger';

export class TelegramLinkResponse {
  @ApiProperty({
    description: 'The name of the Telegram account when it was linked.',
  })
  displayName!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;
}

export class TelegramChannelResponse {
  @ApiProperty({ description: 'Whether the operator configured a bot.' })
  available!: boolean;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'The username of the bot. Null until Stead reached Telegram, and without a bot.',
  })
  botUsername!: string | null;

  @ApiProperty({ type: TelegramLinkResponse, nullable: true })
  link!: TelegramLinkResponse | null;
}

export class TelegramLinkCodeResponse {
  @ApiProperty({
    type: String,
    format: 'uri',
    description:
      'Opens the bot with a one-time code. The person who presses Start there links their account.',
  })
  url!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  expiresAt!: Date;
}
