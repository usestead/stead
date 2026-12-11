import { z } from 'zod';

const PENDING_CHECK_STATES = ['QUEUED', 'IN_PROGRESS', 'PENDING', 'WAITING'];
const PENDING_STATUS_STATES = ['PENDING', 'EXPECTED'];

/** A conclusion or state GitHub reports for a failed check, never reclassified. */
const FAILED_CHECK_CONCLUSIONS = [
  'FAILURE',
  'TIMED_OUT',
  'CANCELLED',
  'STARTUP_FAILURE',
  'ACTION_REQUIRED',
];

const FAILED_STATUS_STATES = ['FAILURE', 'ERROR'];

export const failedCheckSchema = z.object({
  id: z.string(),
  name: z.string(),
  conclusion: z.string(),
});

export type FailedCheck = z.infer<typeof failedCheckSchema>;

export const itemSchema = z.object({
  /** The node id of a review or conversation comment. */
  id: z.string(),
  kind: z.enum(['review', 'comment']),
  author: z.string(),
  url: z.string(),
  at: z.string(),
});

export type ActivityItem = z.infer<typeof itemSchema>;

/**
 * What one observation of a pull request records. The first block is the
 * projection that every poll reads; the second block comes from the targeted
 * reads and carries over while the projection says nothing changed.
 */
export const snapshotSchema = z.object({
  url: z.string(),
  state: z.enum(['OPEN', 'CLOSED', 'MERGED']),
  draft: z.boolean(),
  mergeable: z.enum(['MERGEABLE', 'CONFLICTING', 'UNKNOWN']),
  updatedAt: z.string(),
  head: z.string(),
  ci: z.object({
    /** The rollup state GitHub reports, or null while the head has no check. */
    rollup: z.string().nullable(),
    contexts: z.number().int(),
    pending: z.number().int(),
    /** The rollup, the counts by state, and the suite stamp of the head. */
    signature: z.string(),
  }),
  reviews: z.number().int(),
  comments: z.number().int(),
  /** When the projection last differed from the one before it. */
  changedAt: z.string(),
  failedChecks: z.array(failedCheckSchema),
  /** Reviews and comments of the last 24 hours, and at least the newest 20. */
  items: z.array(itemSchema),
});

export type PullRequestSnapshot = z.infer<typeof snapshotSchema>;

const countSchema = z.object({ state: z.string(), count: z.number().int() });

/** The projection of one pull request node, as the queries select it. */
export const projectionSchema = z.object({
  id: z.string(),
  url: z.string(),
  state: z.enum(['OPEN', 'CLOSED', 'MERGED']),
  isDraft: z.boolean(),
  mergeable: z.enum(['MERGEABLE', 'CONFLICTING', 'UNKNOWN']),
  updatedAt: z.string(),
  headRefOid: z.string(),
  reviews: z.object({ totalCount: z.number().int() }),
  comments: z.object({ totalCount: z.number().int() }),
  commits: z.object({
    nodes: z.array(
      z.object({
        commit: z.object({
          checkSuites: z
            .object({
              nodes: z.array(z.object({ updatedAt: z.string() }).nullable()),
            })
            .nullable(),
          statusCheckRollup: z
            .object({
              state: z.string(),
              contexts: z.object({
                checkRunCount: z.number().int(),
                statusContextCount: z.number().int(),
                checkRunCountsByState: z.array(countSchema).nullable(),
                statusContextCountsByState: z.array(countSchema).nullable(),
              }),
            })
            .nullable(),
        }),
      }),
    ),
  }),
});

export type PullRequestProjection = z.infer<typeof projectionSchema>;

function sumStates(
  counts: ReadonlyArray<{ state: string; count: number }> | null,
  states: ReadonlyArray<string>,
): number {
  return (counts ?? [])
    .filter(({ state }) => states.includes(state))
    .reduce((total, { count }) => total + count, 0);
}

type Rollup = NonNullable<
  PullRequestProjection['commits']['nodes'][number]['commit']['statusCheckRollup']
>;

/** The CI block of a head: the rollup, how many contexts, and a change signature. */
function ciOf(rollup: Rollup | null, suiteStamp: string) {
  if (rollup === null)
    return { rollup: null, contexts: 0, pending: 0, signature: '' };

  const { contexts } = rollup;

  return {
    rollup: rollup.state,
    contexts: contexts.checkRunCount + contexts.statusContextCount,
    // Pending is every unfinished check run plus every unreported status.
    pending:
      sumStates(contexts.checkRunCountsByState, PENDING_CHECK_STATES) +
      sumStates(contexts.statusContextCountsByState, PENDING_STATUS_STATES),
    signature: JSON.stringify([
      rollup.state,
      [...(contexts.checkRunCountsByState ?? [])].sort(byState),
      [...(contexts.statusContextCountsByState ?? [])].sort(byState),
      suiteStamp,
    ]),
  };
}

/**
 * The snapshot of a projection. The CI block of `previous` stands in when the
 * projection has no rollup because a partial error hid it.
 */
export function toSnapshot(
  projection: PullRequestProjection,
  { previous, now }: { previous?: PullRequestSnapshot; now: Date },
): PullRequestSnapshot {
  const commit = projection.commits.nodes[0]?.commit;

  const suiteStamp =
    (commit?.checkSuites?.nodes ?? [])
      .flatMap((suite) => suite?.updatedAt ?? [])
      .sort()
      .at(-1) ?? '';

  const base = {
    url: projection.url,
    state: projection.state,
    draft: projection.isDraft,
    mergeable: projection.mergeable,
    updatedAt: projection.updatedAt,
    head: projection.headRefOid,
    ci: ciOf(commit?.statusCheckRollup ?? null, suiteStamp),
    reviews: projection.reviews.totalCount,
    comments: projection.comments.totalCount,
  };

  const changed =
    previous !== undefined && projectionKey(previous) !== projectionKey(base);

  return {
    ...base,
    changedAt:
      previous === undefined || changed
        ? now.toISOString()
        : previous.changedAt,
    failedChecks: previous?.failedChecks ?? [],
    items: previous?.items ?? [],
  };
}

type Projected = Pick<
  PullRequestSnapshot,
  | 'url'
  | 'state'
  | 'draft'
  | 'mergeable'
  | 'updatedAt'
  | 'head'
  | 'ci'
  | 'reviews'
  | 'comments'
>;

function projectionKey(value: Projected): string {
  const {
    url,
    state,
    draft,
    mergeable,
    updatedAt,
    head,
    ci,
    reviews,
    comments,
  } = value;

  return JSON.stringify([
    url,
    state,
    draft,
    mergeable,
    updatedAt,
    head,
    ci,
    reviews,
    comments,
  ]);
}

function byState(a: { state: string }, b: { state: string }): number {
  return a.state.localeCompare(b.state);
}

/** True when the failed check ids of a head can change what a monitor reports. */
export function isFailingRollup(rollup: string | null): boolean {
  return rollup === 'FAILURE' || rollup === 'ERROR';
}

/** The targeted CI read is due after any of the changes the design lists. */
export function needsCiRead(
  previous: PullRequestSnapshot | undefined,
  next: PullRequestSnapshot,
): boolean {
  if (previous === undefined) return isFailingRollup(next.ci.rollup);

  return (
    previous.head !== next.head ||
    previous.ci.signature !== next.ci.signature ||
    (isFailingRollup(next.ci.rollup) && previous.ci.rollup !== next.ci.rollup)
  );
}

/** The activity read is due when a count or the update time changed. */
export function needsActivityRead(
  previous: PullRequestSnapshot | undefined,
  next: PullRequestSnapshot,
): boolean {
  return (
    previous !== undefined &&
    (previous.reviews !== next.reviews ||
      previous.comments !== next.comments ||
      previous.updatedAt !== next.updatedAt)
  );
}

/** A check context read by the CI query, reduced to what a monitor reports. */
export const contextSchema = z.union([
  z.object({
    __typename: z.literal('CheckRun'),
    id: z.string(),
    name: z.string(),
    conclusion: z.string().nullable(),
  }),
  z.object({
    __typename: z.literal('StatusContext'),
    id: z.string(),
    context: z.string(),
    state: z.string(),
  }),
]);

export type CheckContext = z.infer<typeof contextSchema>;

export function failedChecksOf(
  contexts: ReadonlyArray<CheckContext>,
): Array<FailedCheck> {
  return contexts.flatMap((context) => {
    if (context.__typename === 'CheckRun') {
      return context.conclusion !== null &&
        FAILED_CHECK_CONCLUSIONS.includes(context.conclusion)
        ? [
            {
              id: context.id,
              name: context.name,
              conclusion: context.conclusion,
            },
          ]
        : [];
    }

    return FAILED_STATUS_STATES.includes(context.state)
      ? [{ id: context.id, name: context.context, conclusion: context.state }]
      : [];
  });
}

const ITEM_WINDOW_MS = 24 * 60 * 60 * 1000;
const MIN_ITEMS = 20;

/**
 * The items a snapshot keeps: every item of the last 24 hours, and at least
 * the newest 20, so a burst between two polls reaches a monitor in full.
 */
export function mergeItems(
  previous: ReadonlyArray<ActivityItem>,
  read: ReadonlyArray<ActivityItem>,
  now: Date,
): Array<ActivityItem> {
  const byId = new Map(
    [...previous, ...read].map((item) => [item.id, item] as const),
  );

  const newestFirst = [...byId.values()].sort((a, b) =>
    b.at.localeCompare(a.at),
  );

  const cutoff = now.getTime() - ITEM_WINDOW_MS;

  return newestFirst.filter(
    (item, index) => index < MIN_ITEMS || new Date(item.at).getTime() >= cutoff,
  );
}
