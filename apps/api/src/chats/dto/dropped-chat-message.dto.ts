import { ApiProperty } from '@nestjs/swagger';

import {
  chatMessageDropReasons,
  droppedChatMessageKinds,
  type ChatMessageDropReason,
  type DroppedChatMessage,
} from '../dropped-chat-message';

/** A fallback relay or a failure notice that Stead dropped when a Run ended. */
export class DroppedChatMessageResponse {
  @ApiProperty({ format: 'uuid', description: 'The Run that ended.' })
  runId!: string;

  @ApiProperty({
    format: 'uuid',
    description: 'The user message that the Run executed last.',
  })
  messageId!: string;

  @ApiProperty({ enum: droppedChatMessageKinds })
  kind!: DroppedChatMessage['kind'];

  @ApiProperty({
    enum: chatMessageDropReasons,
    description:
      'Why Stead dropped it: the recipient Chat does not exist, it is ' +
      'archived, it has no available mode or settings for a Run, or the ' +
      'write chain is at its limit.',
  })
  reason!: ChatMessageDropReason;

  @ApiProperty({
    format: 'uuid',
    description: 'The recipient Chat, which can be deleted.',
  })
  recipientChatId!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'The recorded title of the recipient Chat, or null for a Chat without ' +
      'a title.',
  })
  recipientTitle!: string | null;
}
