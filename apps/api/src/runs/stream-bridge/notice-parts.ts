import {
  parseMcpLoginCard,
  type McpLoginCardPart,
} from '../../mcp/mcp-login-card';
import {
  eventPayloadField,
  eventPayloadNumber,
} from '../run-events/run-event-payload';

/** The step-cap marker part (design D6): `type: "data-cap-notice"`, AI SDK
 * v6 data-part shape (payload nested under `.data`) so the SAME part renders
 * live (bridge → `data-cap-notice` stream chunk) and from history. */
export type CapNoticePart = {
  type: 'data-cap-notice';
  data: { stepsUsed: number; maxSteps: number };
};

export type CompactionFailedPart = {
  type: 'data-compaction-failed';
  data: Record<string, never>;
};

export type CompactionDisabledPart = {
  type: 'data-compaction-disabled';
  data: Record<string, never>;
};

/** A display-only part that one Run event records: no model request carries it. */
export type NoticePart =
  | CapNoticePart
  | CompactionFailedPart
  | CompactionDisabledPart
  | McpLoginCardPart;

/** The notice part one Run event records, or `undefined` for any other event. */
export function noticePartOf(
  eventType: string,
  // eslint-disable-next-line anti-slop/no-unknown-parameters -- the raw `run_events.payload` JSONB value; each branch validates what it reads.
  payload: unknown,
): NoticePart | undefined {
  switch (eventType) {
    case 'run.compaction_failed':
      return { type: 'data-compaction-failed', data: {} };
    case 'run.compaction_disabled':
      return { type: 'data-compaction-disabled', data: {} };
    case 'run.mcp_login_card': {
      const card = parseMcpLoginCard(eventPayloadField(payload, 'card'));

      return card === undefined
        ? undefined
        : { type: 'data-mcp-login-card', data: card };
    }

    case 'run.step_cap_reached': {
      const stepsUsed = eventPayloadNumber(payload, 'stepsUsed');
      const maxSteps = eventPayloadNumber(payload, 'maxSteps');

      return stepsUsed === undefined || maxSteps === undefined
        ? undefined
        : { type: 'data-cap-notice', data: { stepsUsed, maxSteps } };
    }

    default:
      return undefined;
  }
}
