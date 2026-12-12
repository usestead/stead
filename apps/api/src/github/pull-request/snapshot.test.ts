import { pullRequestNode } from '../../testing/github-pull-request-api';
import {
  failedChecksOf,
  mergeItems,
  needsActivityRead,
  needsCiRead,
  projectionSchema,
  toSnapshot,
  type ActivityItem,
  type PullRequestProjection,
} from './snapshot';

const NOW = new Date('2026-12-11T10:00:00Z');

function snapshotOf(
  options: Parameters<typeof pullRequestNode>[0],
  previous?: ReturnType<typeof toSnapshot>,
  now = NOW,
) {
  return toSnapshot(projectionSchema.parse(pullRequestNode(options)), {
    previous,
    now,
  });
}

describe('toSnapshot', () => {
  it('counts every unfinished check run and unreported status as pending', () => {
    const snapshot = snapshotOf({
      rollup: {
        state: 'FAILURE',
        checkRuns: [
          { state: 'FAILURE', count: 1 },
          { state: 'IN_PROGRESS', count: 10 },
          { state: 'QUEUED', count: 3 },
          { state: 'WAITING', count: 1 },
          { state: 'SUCCESS', count: 5 },
        ],
        statuses: [
          { state: 'PENDING', count: 2 },
          { state: 'EXPECTED', count: 1 },
          { state: 'SUCCESS', count: 4 },
        ],
      },
    });

    expect(snapshot.ci).toMatchObject({
      rollup: 'FAILURE',
      contexts: 27,
      pending: 17,
    });
  });

  it('has no rollup and no contexts for a head without a check', () => {
    expect(snapshotOf({ rollup: null }).ci).toMatchObject({
      rollup: null,
      contexts: 0,
      pending: 0,
    });
  });

  it('changes the CI signature when only the suite stamp changes', () => {
    const first = snapshotOf({ suite: '2026-12-11T09:00:00Z' });
    const rerun = snapshotOf({ suite: '2026-12-11T09:30:00Z' });

    expect(rerun.ci.signature).not.toBe(first.ci.signature);
  });

  it('keeps the time of the last change while the projection is unchanged', () => {
    const first = snapshotOf({}, undefined, NOW);
    const later = new Date(NOW.getTime() + 120_000);

    expect(snapshotOf({}, first, later).changedAt).toBe(first.changedAt);
    expect(snapshotOf({ comments: 1 }, first, later).changedAt).toBe(
      later.toISOString(),
    );
  });

  it('carries the targeted reads over from the previous snapshot', () => {
    const first = {
      ...snapshotOf({}),
      failedChecks: [{ id: 'c1', name: 'lint', conclusion: 'FAILURE' }],
    };

    expect(snapshotOf({}, first).failedChecks).toEqual(first.failedChecks);
  });
});

describe('toSnapshot edge projections', () => {
  const withCommit = (
    commit:
      | PullRequestProjection['commits']['nodes'][number]['commit']
      | undefined,
  ) =>
    projectionSchema.parse({
      ...pullRequestNode({}),
      commits: { nodes: commit === undefined ? [] : [{ commit }] },
    });

  it('reads a head without a commit node as a head without a check', () => {
    expect(toSnapshot(withCommit(undefined), { now: NOW }).ci).toEqual(
      snapshotOf({ rollup: null }).ci,
    );
  });

  it('stamps CI with the newest suite time and skips a suite GitHub hid', () => {
    const rollup = pullRequestNode({}).commits.nodes[0]?.commit
      .statusCheckRollup;

    const stamped = (nodes: Array<{ updatedAt: string } | null> | null) =>
      toSnapshot(
        withCommit({
          checkSuites: nodes === null ? null : { nodes },
          statusCheckRollup: rollup,
        }),
        { now: NOW },
      ).ci.signature;

    const newest = stamped([{ updatedAt: '2026-12-11T09:30:00Z' }]);

    expect(
      stamped([
        { updatedAt: '2026-12-11T09:30:00Z' },
        null,
        { updatedAt: '2026-12-11T09:00:00Z' },
      ]),
    ).toBe(newest);
    expect(stamped(null)).toBe(stamped([{ updatedAt: '' }]));
    expect(stamped([])).toBe(stamped(null));
  });

  it('signs a head without a check with an empty signature', () => {
    expect(snapshotOf({ rollup: null }).ci.signature).toBe('');
  });

  it('signs the same counts in any order alike, and different counts apart', () => {
    const counts = (
      checkRuns: Array<{ state: string; count: number }>,
      statuses: Array<{ state: string; count: number }>,
    ) => snapshotOf({ rollup: { state: 'PENDING', checkRuns, statuses } }).ci;

    const a = { state: 'SUCCESS', count: 1 };
    const b = { state: 'IN_PROGRESS', count: 2 };
    const c = { state: 'PENDING', count: 3 };
    const d = { state: 'SUCCESS', count: 4 };

    expect(counts([a, b], [c, d]).signature).toBe(
      counts([b, a], [d, c]).signature,
    );
    expect(counts([a, b], [c, d]).signature).not.toBe(
      counts([a, { ...b, count: 5 }], [c, d]).signature,
    );
    expect(counts([a, b], [c, d]).signature).not.toBe(
      counts([a, b], [c, { ...d, count: 5 }]).signature,
    );
  });

  it('counts a pending check run as pending', () => {
    expect(
      snapshotOf({
        rollup: {
          state: 'PENDING',
          checkRuns: [{ state: 'PENDING', count: 4 }],
        },
      }).ci.pending,
    ).toBe(4);
  });
});

describe('failedChecksOf', () => {
  const run = (conclusion: string | null) => ({
    __typename: 'CheckRun' as const,
    id: `run-${conclusion}`,
    name: 'build',
    conclusion,
  });

  const status = (state: string) => ({
    __typename: 'StatusContext' as const,
    id: `status-${state}`,
    context: 'ci/legacy',
    state,
  });

  it('reports every failed conclusion and state, and nothing else', () => {
    const failed = [
      'FAILURE',
      'TIMED_OUT',
      'CANCELLED',
      'STARTUP_FAILURE',
      'ACTION_REQUIRED',
    ];

    expect(
      failedChecksOf([
        ...failed.map(run),
        run('SUCCESS'),
        run('NEUTRAL'),
        run(null),
        status('FAILURE'),
        status('ERROR'),
        status('SUCCESS'),
        status('PENDING'),
      ]).map(({ conclusion }) => conclusion),
    ).toEqual([...failed, 'FAILURE', 'ERROR']);
  });
});

describe('targeted read triggers', () => {
  const quiet = snapshotOf({});

  it('reads CI for a new head, a changed signature, or a rollup that turns failing', () => {
    expect(needsCiRead(quiet, snapshotOf({}))).toBe(false);
    expect(needsCiRead(quiet, snapshotOf({ head: 'b'.repeat(40) }))).toBe(true);
    expect(
      needsCiRead(quiet, snapshotOf({ suite: '2026-12-11T09:59:30Z' })),
    ).toBe(true);
    expect(
      needsCiRead(quiet, snapshotOf({ rollup: { state: 'FAILURE' } })),
    ).toBe(true);
  });

  it('reads CI for a first observation only while its rollup is failing', () => {
    expect(needsCiRead(undefined, snapshotOf({}))).toBe(false);
    expect(needsCiRead(undefined, snapshotOf({ rollup: null }))).toBe(false);
    expect(
      needsCiRead(undefined, snapshotOf({ rollup: { state: 'FAILURE' } })),
    ).toBe(true);
    expect(
      needsCiRead(undefined, snapshotOf({ rollup: { state: 'ERROR' } })),
    ).toBe(true);
  });

  it('does not read CI again for a failing head that did not change', () => {
    const failing = snapshotOf({ rollup: { state: 'FAILURE' } });

    expect(
      needsCiRead(failing, snapshotOf({ rollup: { state: 'FAILURE' } })),
    ).toBe(false);
  });

  it('reads activity when a count or the update time changed', () => {
    expect(needsActivityRead(quiet, snapshotOf({}))).toBe(false);
    expect(needsActivityRead(quiet, snapshotOf({ reviews: 1 }))).toBe(true);
    expect(needsActivityRead(quiet, snapshotOf({ comments: 1 }))).toBe(true);
    expect(
      needsActivityRead(
        quiet,
        snapshotOf({ updatedAt: '2026-12-11T10:01:00Z' }),
      ),
    ).toBe(true);
  });
});

describe('mergeItems', () => {
  const item = (id: string, at: string): ActivityItem => ({
    id,
    kind: 'comment',
    author: 'octocat',
    url: `https://github.com/usestead/stead/pull/7#${id}`,
    at,
  });

  it('keeps the last 24 hours and at least the newest 20', () => {
    const recent = item('new', '2026-12-11T09:00:00Z');

    const old = Array.from({ length: 25 }, (_, index) =>
      item(`old-${index}`, `2026-12-0${(index % 9) + 1}T00:00:00Z`),
    );

    const merged = mergeItems(old, [recent], NOW);

    expect(merged).toHaveLength(20);
    expect(merged[0]).toEqual(recent);
  });

  it('keeps a burst of more than 20 items from the last 24 hours', () => {
    const burst = Array.from({ length: 25 }, (_, index) =>
      item(
        `burst-${index}`,
        `2026-12-11T09:${String(index).padStart(2, '0')}:00Z`,
      ),
    );

    expect(mergeItems([], burst, NOW)).toHaveLength(25);
  });

  it('keeps an item read exactly 24 hours ago beyond the newest 20', () => {
    const newer = Array.from({ length: 20 }, (_, index) =>
      item(`n-${index}`, `2026-12-11T09:${String(index).padStart(2, '0')}:00Z`),
    );

    const edge = item('edge', '2026-12-10T10:00:00Z');
    const older = item('older', '2026-12-10T09:59:59Z');

    expect(
      mergeItems([], [...newer, edge, older], NOW).map(({ id }) => id),
    ).toEqual([...newer.map(({ id }) => id).reverse(), 'edge']);
  });

  it('replaces an item that is read again', () => {
    const first = item('a', '2026-12-11T09:00:00Z');
    const reread = { ...first, author: 'renamed' };

    expect(mergeItems([first], [reread], NOW)).toEqual([reread]);
  });
});
