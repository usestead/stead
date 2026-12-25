/** What ends a Run, and what its terminal transaction reports. */

import { type Message } from '../../db/schema';
import {
  type DeliveredBoundary,
  type DeliveryInput,
} from '../control/segment-delivery';
import { type QuotaRequestState } from '../quota-wake-projection';
import { type SkillCatalogFreeze } from '../run-execution.service';
import { type RunJob } from '../run-queues';
import {
  type AssistantTurnTelemetry,
  type AssistantTurnWrite,
} from '../run-reply-finalizer';
import { type TerminalRunStatus } from '../run-status';
import { type SupersededModelOutput } from '../stream-bridge/superseded-output';

export type FinishRunInput = {
  userId: string;
  runId: string;
  status: TerminalRunStatus;
  /** Complete an empty monitor Run and recheck ordinary notices in this transaction. */
  emptyMonitorTrigger?: true;
  attemptId?: string;
  /** Fence a queue-originated terminal write by its observed queue identity. */
  expectedQueueIdentity?: {
    currentJobId: string | null;
    wakeGeneration: number;
  };
  modelCompleted?: {
    usage?: unknown;
    finishReason: unknown;
    telemetry?: AssistantTurnTelemetry;
  };
  runPayload?: unknown;
  error?: unknown;
  assistantTurn?: AssistantTurnWrite;
  synthesizedTurnTelemetry?: AssistantTurnTelemetry;
  skillCatalogFreeze?: SkillCatalogFreeze;
  boundaryCompaction?: NonNullable<DeliveryInput['boundaryCompaction']>;
  quotaRequest?: QuotaRequestState;
  stepBudgetUsed?: number;
  /**
   * The cut a failed send left, written in this terminal transaction
   * (continue-after-broken-send D6): the reply already holds the kept parts
   * and the notice, and this event names the dropped output.
   */
  superseded?: SupersededModelOutput;
};

export type FinishRunResult =
  | {
      outcome: 'won' | 'errored';
      assistantMessage?: Message;
      /** The Run a completed Run's transaction created for a queue item. */
      promoted?: RunJob;
    }
  | { outcome: 'lost'; finalStatus?: string; assistantMessage?: Message }
  | {
      /**
       * A pending item kept the Run live: the segment's reply is closed and
       * the Run moved onto the delivered message under a new attempt.
       */
      outcome: 'delivered';
      assistantMessage?: Message;
      delivery: DeliveredBoundary;
    };
