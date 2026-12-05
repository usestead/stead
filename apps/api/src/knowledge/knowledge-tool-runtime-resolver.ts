import { Inject, Injectable } from '@nestjs/common';

import {
  KnowledgeFilesystemAdapter,
  type KnowledgeFilesystemBinding,
} from './knowledge-filesystem';
import {
  KnowledgeSpaceService,
  KNOWLEDGE_SPACE_MAX_LIMIT,
  type KnowledgeSpaceBindingResolver,
} from './spaces/knowledge-space.service';
import {
  type KnowledgeToolResolver,
  type KnowledgeToolSpacePage,
} from '../tools/types';
import { type KnowledgeSpaceCursor } from './knowledge-space.cursor';

/**
 * Trusted worker-side Knowledge capability. Binding resolution remains owned
 * by KnowledgeSpaceService; this adapter factory never provisions directories.
 */
@Injectable()
export class KnowledgeToolRuntimeResolver implements KnowledgeToolResolver {
  constructor(
    @Inject(KnowledgeSpaceService)
    private readonly knowledgeSpaces: KnowledgeSpaceBindingResolver,
  ) {}

  resolveBindingForOwnerById(ownerUserId: string, knowledgeSpaceId: string) {
    return this.knowledgeSpaces.resolveBindingForOwnerById(
      ownerUserId,
      knowledgeSpaceId,
    );
  }

  async listForOwnerPage(
    ownerUserId: string,
    after?: KnowledgeSpaceCursor,
  ): Promise<KnowledgeToolSpacePage> {
    const { rows, next } = await this.knowledgeSpaces.listForOwnerPage(
      ownerUserId,
      KNOWLEDGE_SPACE_MAX_LIMIT,
      after,
    );

    const spaces = rows.map((row) => ({
      id: row.knowledgeSpaceId,
      name: row.name,
      createdAt: row.createdAt,
    }));

    return next === undefined ? { spaces } : { spaces, nextCursor: next };
  }

  createAdapter(binding: KnowledgeFilesystemBinding) {
    return new KnowledgeFilesystemAdapter(binding);
  }
}
