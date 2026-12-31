import type { AuthoredContextItemPart } from '../chats/context-item';
import type {
  ChatDelivery,
  Monitor,
  MonitorSourceKind,
  MonitorState,
} from '../db/schema';
import type { Db } from '../db/tenant-db.service';
import type { MonitorDelayReason } from './monitor-run.service';
import type { EndedMonitor } from './monitor-store';
import type { ToolContext, ToolResult } from '../tools/types';

/** The ordered list of `MonitorSource`s. The first that claims a path attaches it. */
export const MONITOR_SOURCES = Symbol('MONITOR_SOURCES');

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
  | 'source_changed'
  | 'pr_closed'
  | 'not_allowed';

export type AttachMonitor = (
  context: ToolContext,
  input: { readonly path: string; readonly durationSeconds?: number },
) => Promise<
  | Extract<ToolResult, { status: 'success' }>
  | {
      status: 'error';
      type: MonitorAttachmentFailure;
      /** A refinement of `unavailable`: the source has no credential to use. */
      reason?: 'no_credential';
    }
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

/** The Owner's view of one monitor. After denial only the id and state remain. */
export type MonitorInspection =
  | { id: string; state: 'denied' }
  | {
      id: string;
      sourceKind: MonitorSourceKind;
      state: Exclude<MonitorState, 'denied'>;
      source: string;
      expiresAt: Date;
      observedAt: Date | null;
      delayReason: MonitorDelayReason | null;
      staleReason: string | null;
      staleSince: Date | null;
      gapReason: string | null;
      gapStart: Date | null;
      gapEnd: Date | null;
      /** Bash only. */
      jobId?: string;
      stdoutTruncated?: boolean;
      stderrTruncated?: boolean;
    };

export interface MonitorSource {
  readonly kind: MonitorSourceKind;
  /** Registers whatever queue work the source needs, once, at worker start. */
  start?(): Promise<void>;
  /** True when this source owns the locator, whether or not the locator is valid. */
  claims(path: string): boolean;
  readonly attach: AttachMonitor;
  /** Under the Chat lock, recheck current authority before returning pending batches. */
  batches(
    tx: Db,
    scope: MonitorScope,
    now: Date,
    selection?: MonitorBatchSelection,
  ): Promise<Array<MonitorBatch>>;
  /** Views of its own monitors, in the order given. Recheck current authority. */
  inspect(
    tx: Db,
    monitors: ReadonlyArray<Monitor>,
    now: Date,
    delay: MonitorDelayReason | null,
  ): Promise<Array<MonitorInspection>>;
  /** Called after a withdrawal clears the batch of one of its monitors. */
  withdrawn(tx: Db, monitorId: string): Promise<void>;
  /** Called, in the same transaction, for each of its monitors on every end. */
  end(tx: Db, ended: ReadonlyArray<EndedMonitor>): Promise<void>;
}
