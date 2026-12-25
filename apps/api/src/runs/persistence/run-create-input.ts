import { type FollowUpAction, type Run, type RunKind } from '../../db/schema';
import { type PermissionMode } from '../../db/schema/permission-mode';

/** What one Run row records; an absent optional field lets the column default apply. */
export type RunCreateInput = {
  id?: string;
  chatId: string;
  messageId: string | null;
  userId: string;
  modelId: string;
  /** Defaults to `modelId`: the selector that resolved to this model. */
  selector?: string | undefined;
  kind?: RunKind | undefined;
  /** Resolved at accept time. Absent stores NULL: the run sends no effort. */
  effort?: string | undefined;
  /** Defaults to `effort`. */
  selectedEffort?: string | undefined;
  /** The Chat selection revision admission read; absent stores NULL. */
  selectionRevision?: number | undefined;
  /** Accepted at message time; absent lets the database default to `default`. */
  permissionMode?: PermissionMode | undefined;
  /** Defaults to owner; copied from the originating item for promotion. */
  origin?: Run['origin'] | undefined;
  /** The follow-up action that started this Run; absent for a chat send. */
  followUpAction?: FollowUpAction | undefined;
  /** The earlier Run this follow-up Run acts on; absent for a chat send. */
  sourceRunId?: string | undefined;
  /** The write chain this Run joins; absent starts a new one. */
  writeChainId?: string | undefined;
};
