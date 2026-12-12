import { z } from 'zod';

import {
  failedCheckSchema,
  isFailingRollup,
  itemSchema,
  type ActivityItem,
  type FailedCheck,
  type PullRequestSnapshot,
} from './snapshot';

/** One pending change of a pull request monitor, in the order it was classified. */
export const changeSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('ci_failure'),
    head: z.string(),
    checks: z.array(failedCheckSchema),
  }),
  z.object({
    kind: z.literal('ci_settled'),
    head: z.string(),
    rollup: z.string(),
    checks: z.array(failedCheckSchema),
  }),
  z.object({ kind: z.literal('activity'), item: itemSchema }),
  z.object({ kind: z.literal('conflict') }),
  z.object({ kind: z.literal('closed'), state: z.enum(['MERGED', 'CLOSED']) }),
  /** A recovered gap. It never wakes the Chat on its own. */
  z.object({
    kind: z.literal('gap'),
    reason: z.string(),
    start: z.string(),
    end: z.string(),
  }),
]);

export type Change = z.infer<typeof changeSchema>;

export const headCiSchema = z.object({
  failedReported: z.array(z.string()),
  failureNoticed: z.boolean(),
  settledSignature: z.string().nullable(),
});

/** What a monitor remembers of one head: reported failures, the failure flag, the reported settlement. */
export type HeadCiState = z.infer<typeof headCiSchema>;

export type MonitorMemory = {
  readonly disclosed: PullRequestSnapshot;
  readonly ci: Readonly<Record<string, HeadCiState>>;
  readonly seen: ReadonlyArray<string>;
  /** Activity at or before this time is quiet. */
  readonly baselineAt: Date;
};

export type Classification = {
  /** The changes that wake the Chat, in the design's table order. */
  readonly changes: ReadonlyArray<Change>;
  readonly disclosed: PullRequestSnapshot;
  readonly ci: Readonly<Record<string, HeadCiState>>;
  readonly seen: ReadonlyArray<string>;
};

/** At arming, the head's failures are reported, and settled CI is a reported settlement. */
export function baselineCi({ ci, head, failedChecks }: PullRequestSnapshot) {
  return {
    [head]: {
      failedReported: failedChecks.map(({ id }) => id),
      failureNoticed: failedChecks.length > 0,
      settledSignature:
        ci.contexts > 0 && ci.pending === 0 ? ci.signature : null,
    },
  };
}

const EMPTY_HEAD: HeadCiState = {
  failedReported: [],
  failureNoticed: false,
  settledSignature: null,
};

/**
 * Compares one observation with what the monitor last disclosed (design D5).
 * Only the current head keeps CI state; a new head starts empty and wakes
 * nothing by itself.
 */
export function classify(
  memory: MonitorMemory,
  observed: PullRequestSnapshot,
): Classification {
  const ci = classifyCi(memory.ci[observed.head] ?? EMPTY_HEAD, observed);
  const activity = newActivity(memory, observed.items);

  // `UNKNOWN` keeps the previous value, and the first known value is the baseline.
  const mergeable =
    observed.mergeable === 'UNKNOWN'
      ? memory.disclosed.mergeable
      : observed.mergeable;

  const conflict =
    memory.disclosed.mergeable === 'MERGEABLE' && mergeable === 'CONFLICTING';

  const closed = observed.state === 'OPEN' ? [] : [observed.state];

  return {
    changes: [
      ...ci.changes,
      ...activity.map((item) => ({ kind: 'activity' as const, item })),
      ...(conflict ? [{ kind: 'conflict' as const }] : []),
      ...closed.map((state) => ({ kind: 'closed' as const, state })),
    ],
    disclosed: { ...observed, mergeable },
    ci: { [observed.head]: ci.state },
    // Seen ids are never trimmed: an old item that slides back into the
    // window after a deletion must stay quiet.
    seen: [...memory.seen, ...activity.map(({ id }) => id)],
  };
}

type CiClassification = { changes: Array<Change>; state: HeadCiState };

/** Rerun, then first failure, then settlement, so one observation can apply all three. */
function classifyCi(
  previous: HeadCiState,
  { head, ci, failedChecks }: PullRequestSnapshot,
): CiClassification {
  const rerun =
    previous.settledSignature !== null &&
    (ci.pending > 0 || ci.signature !== previous.settledSignature);

  let state: HeadCiState = rerun
    ? { ...previous, failureNoticed: false, settledSignature: null }
    : previous;

  const changes: Array<Change> = [];

  const unreported = failedChecks.filter(
    ({ id }) => !state.failedReported.includes(id),
  );

  if (
    isFailingRollup(ci.rollup) &&
    unreported.length > 0 &&
    !state.failureNoticed
  ) {
    changes.push({ kind: 'ci_failure', head, checks: unreported });
    state = { ...report(state, failedChecks), failureNoticed: true };
  }

  if (
    ci.contexts > 0 &&
    ci.pending === 0 &&
    ci.rollup !== null &&
    ci.signature !== state.settledSignature
  ) {
    changes.push({
      kind: 'ci_settled',
      head,
      rollup: ci.rollup,
      checks: failedChecks,
    });
    state = { ...report(state, failedChecks), settledSignature: ci.signature };
  }

  return { changes, state };
}

/** Every failed check of the head joins the reported set once a notice names the head's CI. */
function report(
  state: HeadCiState,
  failed: ReadonlyArray<FailedCheck>,
): HeadCiState {
  return {
    ...state,
    failedReported: [
      ...new Set([...state.failedReported, ...failed.map(({ id }) => id)]),
    ],
  };
}

/** Unseen reviews and comments made after the baseline, oldest first. */
function newActivity(
  { seen, baselineAt }: MonitorMemory,
  items: ReadonlyArray<ActivityItem>,
): Array<ActivityItem> {
  const seenIds = new Set(seen);

  return items
    .filter(
      ({ id, at }) =>
        !seenIds.has(id) && new Date(at).getTime() > baselineAt.getTime(),
    )
    .sort((a, b) => a.at.localeCompare(b.at));
}
