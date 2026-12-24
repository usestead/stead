import { and, eq } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';

import { ChatsRepository } from '../chats/chats-repository';
import { reports, runs, type ReportType } from '../db/schema';
import { type Db } from '../db/tenant-db.service';

const MAX_REPORTS_PER_RUN = 20;

/** The Run and tool call that report, all from the trusted tool context. */
type ReportSource = {
  readonly ownerUserId: string;
  readonly chatId: string;
  readonly runId: string;
  readonly toolCallId: string;
  readonly steadVersion: string;
};

type ReportContent = {
  readonly type: ReportType;
  readonly description: string;
};

type ReportRecordResult =
  | { readonly status: 'recorded'; readonly id: string }
  | { readonly status: 'not_found' | 'limit' };

export class ReportStore {
  constructor(private readonly tx: Db) {}

  /**
   * Stores one report. The Chat row lock serializes the reports of a Run, so
   * the count is exact (assistant-reports design D3).
   */
  async record(
    source: ReportSource,
    content: ReportContent,
  ): Promise<ReportRecordResult> {
    const { ownerUserId, chatId, runId } = source;

    await new ChatsRepository(this.tx).lock(chatId, ownerUserId);

    // Copied, because a model switch and a steer change them later.
    const [run] = await this.tx
      .select({ modelId: runs.modelId, messageId: runs.messageId })
      .from(runs)
      .where(and(eq(runs.id, runId), eq(runs.chatId, chatId)));

    // The Run goes with its Chat, so this also covers a deleted Chat.
    if (run === undefined) return { status: 'not_found' };

    if (
      (await this.tx.$count(reports, eq(reports.runId, runId))) >=
      MAX_REPORTS_PER_RUN
    )
      return { status: 'limit' };

    const id = uuidv7();

    await this.tx.insert(reports).values({ id, ...source, ...content, ...run });

    return { status: 'recorded', id };
  }
}
