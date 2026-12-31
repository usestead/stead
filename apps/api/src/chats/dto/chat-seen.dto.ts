import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';

import { type UnseenRunOutcome } from '../chat-seen-markers.repository';

/** The body of `PUT /api/v1/chats/:id/seen`. */
export class MarkChatSeenDto {
  @ApiProperty({
    format: 'uuid',
    description: 'The ended Run that the client displayed.',
  })
  @IsUUID()
  runId!: string;
}

export class ChatUnseenRunResponse {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({
    enum: ['completed', 'failed'],
    description: 'How the Run ended; an expired Run reads as `failed`.',
  })
  outcome!: UnseenRunOutcome;
}
