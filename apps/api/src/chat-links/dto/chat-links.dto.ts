import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';

import { chatLinkOrigins, type ChatLinkOrigin } from '../../db/schema';

export class AddChatLinkDto {
  @ApiProperty({
    minLength: 1,
    maxLength: 2048,
    example: 'https://github.com/usestead/stead/pull/7',
    description:
      'A GitHub pull request or GitLab merge request URL. A query and a fragment are removed; any other URL is refused with `invalid_path`.',
  })
  @IsString()
  @MinLength(1)
  @MaxLength(2048)
  url!: string;
}

export class ChatLinkCiResponse {
  @ApiProperty({ example: 'SUCCESS', description: 'The CI rollup state.' })
  state!: string;

  @ApiProperty({
    description: 'The checks or pipeline jobs of the head that run.',
  })
  total!: number;

  @ApiProperty({ description: 'The checks among them that passed.' })
  passed!: number;
}

export class ChatLinkStatusResponse {
  @ApiProperty({
    description: 'Author-controlled text: render it as plain text.',
  })
  title!: string;

  @ApiProperty({ enum: ['OPEN', 'CLOSED', 'MERGED'] })
  state!: 'OPEN' | 'CLOSED' | 'MERGED';

  @ApiProperty()
  isDraft!: boolean;

  @ApiProperty()
  additions!: number;

  @ApiProperty()
  deletions!: number;

  @ApiProperty({
    type: () => ChatLinkCiResponse,
    nullable: true,
    description: 'Null while the head has no check.',
  })
  ci!: ChatLinkCiResponse | null;
}

export class ChatLinkResponse {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'https://github.com/usestead/stead/pull/7' })
  url!: string;

  @ApiProperty({ example: 7 })
  number!: number;

  @ApiProperty({ enum: chatLinkOrigins })
  origin!: ChatLinkOrigin;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({
    type: () => ChatLinkStatusResponse,
    nullable: true,
    description:
      'Null without `read`, when `read` refuses the URL, or when the forge returned nothing. A pull request also needs the GitHub token, and a merge request the `gitlab` web adapter.',
  })
  status!: ChatLinkStatusResponse | null;
}

export class ChatLinksResponse {
  @ApiProperty({
    type: () => [ChatLinkResponse],
    description: 'The links of the Chat, oldest first.',
  })
  items!: Array<ChatLinkResponse>;
}
