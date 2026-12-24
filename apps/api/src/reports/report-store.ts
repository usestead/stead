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
   * Stores one report, or returns the one this tool call already stored. The
   * Chat row lock serializes the reports of a Run, so the count is exact
   * (assistant-reports design D3).
   */
  async record(
    source: ReportSource,
    content: ReportContent,
  ): Promise<ReportRecordResult> {
    const { ownerUserId, chatId, runId, toolCallId } = source;

    const chat = await new ChatsRepository(this.tx).lock(chatId, ownerUserId);

    if (chat === undefined) return { status: 'not_found' };

    // At most the bound, so one read answers both questions.
    const held = await this.tx
      .select({ id: reports.id, toolCallId: reports.toolCallId })
      .from(reports)
      .where(eq(reports.runId, runId));

    const existing = held.find((row) => row.toolCallId === toolCallId);

    if (existing !== undefined) return { status: 'recorded', id: existing.id };

    if (held.length >= MAX_REPORTS_PER_RUN) return { status: 'limit' };

    const [run] = await this.tx
      .select({ modelId: runs.modelId })
      .from(runs)
      .where(and(eq(runs.id, runId), eq(runs.chatId, chatId)));

    if (run === undefined) return { status: 'not_found' };

    const id = uuidv7();

    await this.tx
      .insert(reports)
      .values({ id, ...source, ...content, modelId: run.modelId });

    return { status: 'recorded', id };
  }
}
