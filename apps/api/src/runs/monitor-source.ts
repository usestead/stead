import type { AuthoredContextItemPart } from '../chats/context-item';
import type { ChatDelivery } from '../db/schema';
import type { Db } from '../db/tenant-db.service';
import type { ToolContext, ToolResult } from '../tools/types';

export const MONITOR_SOURCE = Symbol('MONITOR_SOURCE');

export type MonitorScope = {
  readonly chatId: string;
  readonly ownerUserId: string;
};

export type MonitorAttachmentFailure =
  | 'invalid_path'
  | 'invalid_duration'
  | 'not_found'
  | 'job_settled'
  | 'limit'
  | 'unavailable'
  | 'permission_denied'
  | 'source_changed';

export type AttachMonitor = (
  context: ToolContext,
  input: { readonly path: string; readonly durationSeconds?: number },
) => Promise<
  | Extract<ToolResult, { status: 'success' }>
  | { status: 'error'; type: MonitorAttachmentFailure }
>;

export type MonitorBatch = {
  readonly monitorId: string;
  readonly source: string;
  readonly delivery: ChatDelivery;
  readonly eligibleAt: Date;
  /** Changes whenever a prepared excerpt no longer represents this batch. */
  readonly revision: string;
  retry(tx: Db, due: Date): Promise<void>;
  prepare(runId: string): Promise<{
    readonly item: AuthoredContextItemPart;
    /** Called only after revalidation and pending-item acknowledgement, in the same transaction. */
    advance(tx: Db): Promise<void>;
  }>;
};

export type MonitorBatchSelection = {
  readonly includeUnready?: boolean;
  readonly monitorId?: string;
};

export interface MonitorSource {
  readonly attach: AttachMonitor;
  /** Under the Chat lock, recheck current authority before returning pending batches. */
  batches(
    tx: Db,
    scope: MonitorScope,
    now: Date,
    selection?: MonitorBatchSelection,
  ): Promise<Array<MonitorBatch>>;
  withdraw(
    tx: Db,
    scope: MonitorScope,
    batch: { readonly monitorId: string; readonly deliveryId: string },
  ): Promise<boolean>;
  archive(tx: Db, scope: MonitorScope): Promise<void>;
}
