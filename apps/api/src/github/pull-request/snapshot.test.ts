import { pullRequestNode } from '../../testing/github-pull-request-api';
import {
  mergeItems,
  needsActivityRead,
  needsCiRead,
  projectionSchema,
  toSnapshot,
  type ActivityItem,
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

  it('replaces an item that is read again', () => {
    const first = item('a', '2026-12-11T09:00:00Z');

    expect(mergeItems([first], [first], NOW)).toEqual([first]);
  });
});
