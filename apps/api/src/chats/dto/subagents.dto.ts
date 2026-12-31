import { ApiProperty } from '@nestjs/swagger';

import { runStatus, type RunStatus } from '../../db/schema';
import { type SubagentState } from '../subagents.repository';

export class SubagentResponse {
  @ApiProperty({ format: 'uuid' })
  chatId!: string;

  @ApiProperty({ type: String, nullable: true })
  title!: string | null;

  @ApiProperty({
    enum: runStatus.enumValues,
    description: 'The status of the latest Run of the subagent.',
  })
  runStatus!: RunStatus;

  @ApiProperty({ format: 'date-time' })
  createdAt!: Date;
}

export class SubagentsResponse {
  @ApiProperty({
    type: () => [SubagentResponse],
    description: 'The newest 100 subagents of the Chat, newest first.',
  })
  items!: Array<SubagentResponse>;
}

export function toSubagentResponse(subagent: SubagentState): SubagentResponse {
  return {
    chatId: subagent.chatId,
    title: subagent.title,
    runStatus: subagent.run.status,
    createdAt: subagent.createdAt,
  };
}
