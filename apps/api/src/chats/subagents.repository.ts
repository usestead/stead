/** The Chats that `task` creates, by the Chat that created them (subagents). */

import { and, countDistinct, eq } from 'drizzle-orm';

import { chats, runs, type Chat } from '../db/schema';
import { type PermissionMode } from '../db/schema/permission-mode';
import { type Db } from '../db/tenant-db.service';
import { nonTerminalRun } from '../runs/run-status';

type NewSubagent = {
  readonly id: string;
  readonly title: string;
  readonly modelSelection: Chat['modelSelection'];
  readonly spawnedByRunId: string;
  readonly spawnedByToolCallId: string;
  readonly spawnPermissionMode: PermissionMode;
};

export class SubagentsRepository {
  constructor(private readonly db: Db) {}

  /**
   * A new Chat beside its creator: the same owner, Project, and Workspace
   * binding. Nothing is told there yet, so its first turn narrates the
   * Workspace as any new Chat does.
   */
  async create(creator: Chat, subagent: NewSubagent): Promise<Chat> {
    const [created] = await this.db
      .insert(chats)
      .values({
        ...subagent,
        ownerUserId: creator.ownerUserId,
        spawnedByChatId: creator.id,
        projectId: creator.projectId,
        workspaceRoot: creator.workspaceRoot,
        workspaceExecutorId: creator.workspaceExecutorId,
        workspaceGeneration: creator.workspaceGeneration,
        workspacePin: creator.workspacePin,
      })
      .returning();

    return created;
  }

  /** The subagents of a Chat with a Run that is not terminal. */
  async countLive(chatId: string, ownerUserId: string): Promise<number> {
    const [row] = await this.db
      .select({ live: countDistinct(chats.id) })
      .from(chats)
      .innerJoin(runs, eq(runs.chatId, chats.id))
      .where(
        and(
          eq(chats.spawnedByChatId, chatId),
          eq(chats.ownerUserId, ownerUserId),
          nonTerminalRun(),
        ),
      );

    return row?.live ?? 0;
  }
}
