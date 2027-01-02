import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsUUID } from 'class-validator';

export class ListSkillMentionsQueryDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'The Chat the mention is for. Omit it for a Chat that does not exist yet: the list then holds the operator skills.',
  })
  @IsOptional()
  @IsUUID()
  chatId?: string;
}

/** Where a skill comes from; the response never names a directory. */
export const SKILL_MENTION_ORIGINS = ['operator', 'workspace'] as const;

export class SkillMentionResponse {
  @ApiProperty()
  name!: string;

  @ApiProperty()
  description!: string;

  @ApiProperty({ enum: SKILL_MENTION_ORIGINS })
  origin!: (typeof SKILL_MENTION_ORIGINS)[number];
}

export class SkillMentionCollectionResponse {
  @ApiProperty({ type: () => [SkillMentionResponse] })
  items!: Array<SkillMentionResponse>;

  @ApiProperty({
    description:
      'False when a skill source was not read completely, so a skill can be missing from items.',
  })
  complete!: boolean;
}
