import { and, desc, eq, inArray, sql } from 'drizzle-orm';

import { chats, chatSeenMarkers, runs, type RunStatus } from '../db/schema';
import { type Db } from '../db/tenant-db.service';
import { isTerminalRunStatus } from '../runs/run-status';

export type UnseenRunOutcome = 'completed' | 'failed';

/** The latest turn Run of a Chat when it ended and its user has not seen it. */
export type UnseenRun = { id: string; outcome: UnseenRunOutcome };

/** The ends that leave a mark; the owner caused a `cancelled` one. */
const MARKED_STATUSES = [
  'completed',
  'failed',
  'expired',
] as const satisfies ReadonlyArray<RunStatus>;

export class ChatSeenMarkersRepository {
  constructor(private readonly db: Db) {}

  /**
   * The unseen Runs of `chatIds`, by Chat id; a Chat without one is absent.
   * Derived on each read (unseen-chat-outcomes design D1): one
   * `runs_chat_created_idx` probe per Chat finds its latest turn Run.
   */
  async findUnseenRuns(
    userId: string,
    chatIds: ReadonlyArray<string>,
  ): Promise<Map<string, UnseenRun>> {
    if (chatIds.length === 0) return new Map();

    const latest = this.latestTurnRun(chats.id).as('latest_turn_run');

    const rows = await this.db
      .select({ chatId: chats.id, runId: latest.id, status: latest.status })
      .from(chats)
      .innerJoinLateral(latest, sql`true`)
      .leftJoin(
        chatSeenMarkers,
        and(
          eq(chatSeenMarkers.chatId, chats.id),
          eq(chatSeenMarkers.userId, userId),
        ),
      )
      .where(
        and(
          eq(chats.ownerUserId, userId),
          sql`${chats.id} = ANY(${sql.param([...chatIds])}::uuid[])`,
          inArray(latest.status, [...MARKED_STATUSES]),
          sql`${chatSeenMarkers.seenRunId} IS DISTINCT FROM ${latest.id}`,
        ),
      );

    return new Map(
      rows.map(({ chatId, runId, status }) => [
        chatId,
        {
          id: runId,
          outcome: status === 'completed' ? 'completed' : 'failed',
        },
      ]),
    );
  }

  /**
   * Record that the user saw how `runId` ended. Only the latest turn Run of the
   * Chat moves the marker, and only after it ended (design D2): a late request
   * must not clear a newer outcome, and a live Run has none yet. `false` when
   * the Chat holds no such Run for this user.
   *
   * The requests of one user for one Chat run one at a time, from the check to
   * the write, so a delayed one cannot move the marker back to an older Run.
   */
  async markSeen(
    userId: string,
    chatId: string,
    runId: string,
  ): Promise<boolean> {
    await this.db.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`chat-seen:${userId}:${chatId}`}::text, 0))`,
    );

    const [named] = await this.db
      .select({ id: runs.id })
      .from(runs)
      .where(
        and(
          eq(runs.id, runId),
          eq(runs.chatId, chatId),
          eq(runs.userId, userId),
        ),
      );

    if (!named) return false;

    const [latest] = await this.latestTurnRun(chatId);

    if (latest?.id !== runId || !isTerminalRunStatus(latest.status))
      return true;

    // A repeated request writes no row, so it notifies no device.
    await this.db
      .insert(chatSeenMarkers)
      .values({ userId, chatId, seenRunId: runId })
      .onConflictDoUpdate({
        target: [chatSeenMarkers.userId, chatSeenMarkers.chatId],
        set: { seenRunId: runId },
        setWhere: sql`${chatSeenMarkers.seenRunId} <> ${runId}`,
      });

    return true;
  }

  /** A Chat's Runs never overlap, so creation time orders them. */
  private latestTurnRun(chatId: typeof chats.id | string) {
    return this.db
      .select({ id: runs.id, status: runs.status })
      .from(runs)
      .where(and(eq(runs.chatId, chatId), eq(runs.kind, 'turn')))
      .orderBy(desc(runs.createdAt), desc(runs.id))
      .limit(1);
  }
}
