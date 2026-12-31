/** The Chats that `task` creates, by the Chat that created them (subagents). */

import { and, countDistinct, desc, eq, sql } from 'drizzle-orm';

import { chats, runs, type Chat, type RunStatus } from '../db/schema';
import { type PermissionMode } from '../db/schema/permission-mode';
import { type Db } from '../db/tenant-db.service';
import { nonTerminalRun } from '../runs/run-status';
import { startedByOwner } from '../runs/started-by-owner';

type NewSubagent = {
  readonly id: string;
  readonly title: string;
  readonly modelSelection: Chat['modelSelection'];
  readonly spawnedByRunId: string;
  readonly spawnedByToolCallId: string;
  readonly spawnPermissionMode: PermissionMode;
};

/** A subagent with its latest Run; one always exists, as `task` starts it. */
export type SubagentState = {
  readonly chatId: string;
  readonly title: string | null;
  readonly createdAt: Date;
  readonly run: {
    readonly id: string;
    readonly status: RunStatus;
    readonly startedByOwner: boolean;
  };
};

/** The most subagents one list holds. */
const LIST_LIMIT = 100;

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

  /** The newest subagents of a Chat, or only the one `subagentId` names. */
  async list(
    chatId: string,
    ownerUserId: string,
    subagentId?: string,
  ): Promise<Array<SubagentState>> {
    const latest = this.db
      .select({
        id: runs.id,
        status: runs.status,
        startedByOwner: startedByOwner(this.db).as('started_by_owner'),
      })
      .from(runs)
      .where(eq(runs.chatId, chats.id))
      // A live Run is the latest one, also when the clock stepped back.
      .orderBy(desc(nonTerminalRun()), desc(runs.createdAt), desc(runs.id))
      .limit(1)
      .as('latest_run');

    return this.db
      .select({
        chatId: chats.id,
        title: chats.title,
        createdAt: chats.createdAt,
        run: {
          id: latest.id,
          status: latest.status,
          startedByOwner: latest.startedByOwner,
        },
      })
      .from(chats)
      .innerJoinLateral(latest, sql`true`)
      .where(
        and(
          eq(chats.spawnedByChatId, chatId),
          eq(chats.ownerUserId, ownerUserId),
          subagentId === undefined ? undefined : eq(chats.id, subagentId),
        ),
      )
      .orderBy(desc(chats.createdAt), desc(chats.id))
      .limit(LIST_LIMIT);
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
