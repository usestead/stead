import { Injectable } from '@nestjs/common';
import { and, count, desc, eq, lt, sql, type SQL } from 'drizzle-orm';

import {
  chats,
  messages,
  reports,
  users,
  type ReportType,
} from '../../db/schema';
import { type Db, TenantDbService } from '../../db/tenant-db.service';
import {
  type AdministrationReportPageResponse,
  type ReportPageResponse,
} from '../dto/reports.dto';

type ReportPageQuery = {
  readonly type?: ReportType;
  readonly before?: string;
  readonly limit: number;
};

/** The columns every reader of a report receives. */
const REPORT_FIELDS = {
  id: reports.id,
  type: reports.type,
  description: reports.description,
  modelId: reports.modelId,
  steadVersion: reports.steadVersion,
  createdAt: reports.createdAt,
  chatId: reports.chatId,
};

/** Ids are UUIDv7, so the last id of a page is the cursor of the next. */
function pageFilter({ type, before }: ReportPageQuery) {
  return and(
    type === undefined ? undefined : eq(reports.type, type),
    before === undefined ? undefined : lt(reports.id, before),
  );
}

/** Splits off the one extra row that says whether another page exists. */
function toPage<Row extends { id: string }>(rows: Array<Row>, limit: number) {
  const items = rows.slice(0, limit);
  const last = items.at(-1);

  return {
    items,
    nextCursor: rows.length > limit && last ? last.id : null,
  };
}

function countByType(tx: Db, scope?: SQL) {
  return tx
    .select({ type: reports.type, count: count() })
    .from(reports)
    .where(scope)
    .groupBy(reports.type)
    .orderBy(reports.type);
}

@Injectable()
export class ReportsService {
  constructor(private readonly tenantDb: TenantDbService) {}

  /** One newest-first page of the owner's reports. */
  async listOwned(
    ownerUserId: string,
    query: ReportPageQuery,
  ): Promise<ReportPageResponse> {
    const owned = eq(reports.ownerUserId, ownerUserId);

    return this.tenantDb.runAs(ownerUserId, async (tx) => {
      const rows = await tx
        .select({
          ...REPORT_FIELDS,
          chatTitle: chats.title,
          messageSequence: messages.seq,
        })
        .from(reports)
        .innerJoin(chats, eq(chats.id, reports.chatId))
        .leftJoin(messages, eq(messages.id, reports.messageId))
        .where(and(owned, pageFilter(query)))
        .orderBy(desc(reports.id))
        .limit(query.limit + 1);

      return {
        ...toPage(rows, query.limit),
        counts: await countByType(tx, owned),
      };
    });
  }

  /**
   * One newest-first page of the reports of all owners. The caller must have
   * checked Administration access. The marker is transaction-local and admits
   * a SELECT on `reports` only, and the empty tenant identity keeps every
   * private Chat out of reach (assistant-reports design D5).
   */
  async listAll(
    query: ReportPageQuery,
  ): Promise<AdministrationReportPageResponse> {
    return this.tenantDb.runAsPublic(async (tx) => {
      await tx.execute(
        sql`select set_config('app.reports_administration', '1', true)`,
      );

      const rows = await tx
        .select({
          ...REPORT_FIELDS,
          runId: reports.runId,
          owner: { id: users.id, name: users.name, email: users.email },
        })
        .from(reports)
        .innerJoin(users, eq(users.id, reports.ownerUserId))
        .where(pageFilter(query))
        .orderBy(desc(reports.id))
        .limit(query.limit + 1);

      return { ...toPage(rows, query.limit), counts: await countByType(tx) };
    });
  }

  /** Deletes the owner's report; false for an absent or foreign one alike. */
  async deleteOwned(ownerUserId: string, id: string): Promise<boolean> {
    const deleted = await this.tenantDb.runAs(ownerUserId, (tx) =>
      tx
        .delete(reports)
        .where(and(eq(reports.id, id), eq(reports.ownerUserId, ownerUserId)))
        .returning({ id: reports.id }),
    );

    return deleted.length > 0;
  }
}
