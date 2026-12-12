import {
  baselineCi,
  changeSchema,
  classify,
  type HeadCiState,
  type MonitorMemory,
} from './classify';
import type { ActivityItem, PullRequestSnapshot } from './snapshot';

const BASELINE = new Date('2026-12-01T12:00:00Z');

type SnapshotFields = {
  head?: string;
  state?: PullRequestSnapshot['state'];
  mergeable?: PullRequestSnapshot['mergeable'];
  rollup?: string | null;
  contexts?: number;
  pending?: number;
  stamp?: string;
  failed?: ReadonlyArray<string>;
  items?: ReadonlyArray<ActivityItem>;
  draft?: boolean;
};

function snapshot(fields: SnapshotFields = {}): PullRequestSnapshot {
  const rollup = fields.rollup === undefined ? 'SUCCESS' : fields.rollup;
  const contexts = fields.contexts ?? 2;
  const pending = fields.pending ?? 0;

  return {
    url: 'https://github.com/usestead/stead/pull/7',
    state: fields.state ?? 'OPEN',
    draft: fields.draft ?? false,
    mergeable: fields.mergeable ?? 'MERGEABLE',
    updatedAt: '2026-12-01T12:00:00Z',
    head: fields.head ?? 'a1',
    ci: {
      rollup,
      contexts,
      pending,
      signature: JSON.stringify([
        rollup,
        contexts,
        pending,
        fields.stamp ?? 's1',
      ]),
    },
    reviews: 0,
    comments: 0,
    changedAt: '2026-12-01T12:00:00Z',
    failedChecks: (fields.failed ?? []).map((id) => ({
      id,
      name: `job ${id}`,
      conclusion: 'FAILURE',
    })),
    items: [...(fields.items ?? [])],
  };
}

function item(id: string, minutes: number): ActivityItem {
  return {
    id,
    kind: 'review',
    author: `reviewer-${id}`,
    url: `https://github.com/usestead/stead/pull/7#${id}`,
    at: new Date(BASELINE.getTime() + minutes * 60_000).toISOString(),
  };
}

function memory(
  disclosed: PullRequestSnapshot,
  ci: Record<string, HeadCiState> = {},
  seen: ReadonlyArray<string> = [],
): MonitorMemory {
  return { disclosed, ci, seen, baselineAt: BASELINE };
}

/** Classifies a sequence of observations from a monitor armed on the first. */
function run(
  start: PullRequestSnapshot,
  observations: ReadonlyArray<PullRequestSnapshot>,
  ci: Record<string, HeadCiState> = baselineCi(start),
) {
  let current = memory(start, ci);
  const kinds: Array<Array<string>> = [];

  for (const observed of observations) {
    const result = classify(current, observed);

    kinds.push(result.changes.map(({ kind }) => kind));
    current = {
      disclosed: result.disclosed,
      ci: result.ci,
      seen: result.seen,
      baselineAt: current.baselineAt,
    };
  }

  return kinds;
}

const RUNNING = { rollup: 'PENDING', pending: 15, contexts: 15 } as const;

describe('classify', () => {
  it.each<
    [
      string,
      PullRequestSnapshot,
      Array<PullRequestSnapshot>,
      Array<Array<string>>,
    ]
  >([
    [
      'a first failure wakes before 14 running checks finish, and the next failure does not',
      snapshot(RUNNING),
      [
        snapshot({
          rollup: 'FAILURE',
          pending: 14,
          contexts: 15,
          failed: ['c1'],
        }),
        snapshot({
          rollup: 'FAILURE',
          pending: 13,
          contexts: 15,
          failed: ['c1', 'c2'],
        }),
      ],
      [['ci_failure'], []],
    ],
    [
      'CI that settles between two observations wakes once',
      snapshot({ head: 'a0' }),
      [snapshot({ head: 'a1' }), snapshot({ head: 'a1' })],
      [['ci_settled'], []],
    ],
    [
      'a head without checks does not settle',
      snapshot({ head: 'a0' }),
      [snapshot({ head: 'a1', rollup: null, contexts: 0 })],
      [[]],
    ],
    [
      'a push is not a wake, and a failure on the new head is',
      snapshot({ ...RUNNING, head: 'a0' }),
      [
        snapshot({ ...RUNNING, head: 'a1' }),
        snapshot({
          rollup: 'FAILURE',
          pending: 3,
          contexts: 15,
          head: 'a1',
          failed: ['c1'],
        }),
      ],
      [[], ['ci_failure']],
    ],
    [
      'a label, title, or draft change is silent',
      snapshot(),
      [snapshot({ draft: true })],
      [[]],
    ],
    [
      'a conflict wakes once, and UNKNOWN does not repeat it',
      snapshot(),
      [
        snapshot({ mergeable: 'CONFLICTING' }),
        snapshot({ mergeable: 'UNKNOWN' }),
        snapshot({ mergeable: 'CONFLICTING' }),
      ],
      [['conflict'], [], []],
    ],
    [
      'unknown mergeability at start makes the first known value the baseline',
      snapshot({ mergeable: 'UNKNOWN' }),
      [snapshot({ mergeable: 'CONFLICTING' })],
      [[]],
    ],
    [
      'a merge wakes',
      snapshot(),
      [snapshot({ state: 'MERGED' })],
      [['closed']],
    ],
    [
      'reviews made after the baseline wake, oldest first, once each',
      snapshot({ items: [item('old', -5)] }),
      [
        snapshot({ items: [item('old', -5), item('r2', 3), item('r1', 2)] }),
        snapshot({ items: [item('old', -5), item('r2', 3), item('r1', 2)] }),
      ],
      [['activity', 'activity'], []],
    ],
  ])('%s', (_name, start, observations, expected) => {
    expect(run(start, observations)).toEqual(expected);
  });

  it('wakes again for a rerun after settlement that fails again', () => {
    const start = snapshot({ rollup: 'FAILURE', failed: ['c1'] });

    const ci = {
      a1: {
        failedReported: ['c1'],
        failureNoticed: true,
        settledSignature: start.ci.signature,
      },
    };

    expect(
      run(
        start,
        [
          snapshot({ rollup: 'FAILURE', pending: 1, failed: ['c1'] }),
          snapshot({ rollup: 'FAILURE', failed: ['c1-rerun'], stamp: 's2' }),
        ],
        ci,
      ),
    ).toEqual([[], ['ci_failure', 'ci_settled']]);
  });

  it('applies rerun, failure, and settlement to a rerun between two idle observations', () => {
    const start = snapshot({ rollup: 'FAILURE', failed: ['c1'] });

    const result = classify(
      memory(start, {
        a1: {
          failedReported: ['c1'],
          failureNoticed: true,
          settledSignature: start.ci.signature,
        },
      }),
      snapshot({ rollup: 'FAILURE', failed: ['c1-rerun'], stamp: 's2' }),
    );

    expect(result.changes).toEqual([
      {
        kind: 'ci_failure',
        head: 'a1',
        checks: [
          { id: 'c1-rerun', name: 'job c1-rerun', conclusion: 'FAILURE' },
        ],
      },
      {
        kind: 'ci_settled',
        head: 'a1',
        rollup: 'FAILURE',
        checks: [
          { id: 'c1-rerun', name: 'job c1-rerun', conclusion: 'FAILURE' },
        ],
      },
    ]);
  });

  it('does not repeat a check that was not rerun', () => {
    const start = snapshot({ rollup: 'FAILURE', failed: ['c1', 'c2'] });

    const ci = {
      a1: {
        failedReported: ['c1', 'c2'],
        failureNoticed: true,
        settledSignature: start.ci.signature,
      },
    };

    const [, settled] = run(
      start,
      [
        snapshot({ rollup: 'FAILURE', pending: 1, failed: ['c2'] }),
        snapshot({ rollup: 'SUCCESS', failed: ['c2'], stamp: 's2' }),
      ],
      ci,
    );

    expect(settled).toEqual(['ci_settled']);
  });

  it('reports the cancelled conclusion of a first failure as GitHub gives it', () => {
    const observed = snapshot({ rollup: 'FAILURE', pending: 3 });

    const result = classify(memory(snapshot(RUNNING)), {
      ...observed,
      failedChecks: [{ id: 'c1', name: 'build', conclusion: 'CANCELLED' }],
    });

    expect(result.changes).toEqual([
      {
        kind: 'ci_failure',
        head: 'a1',
        checks: [{ id: 'c1', name: 'build', conclusion: 'CANCELLED' }],
      },
    ]);
  });

  it('adds every one of 25 new reviews from one observation', () => {
    const items = Array.from({ length: 25 }, (_, index) =>
      item(`r${index}`, index + 1),
    );

    const start = snapshot();

    const result = classify(
      memory(start, baselineCi(start)),
      snapshot({ items }),
    );

    expect(result.changes).toHaveLength(25);
  });

  it('wakes for a draft submitted after a newer reply', () => {
    const reply = item('reply', 5);
    const draft = item('draft', 3);

    const kinds = run(snapshot(), [
      snapshot({ items: [reply] }),
      snapshot({ items: [draft, reply] }),
    ]);

    expect(kinds).toEqual([['activity'], ['activity']]);
  });

  it('keeps an old item quiet when a deletion slides it back into the window', () => {
    const seenOnce = item('r1', 1);

    const kinds = run(snapshot(), [
      snapshot({ items: [seenOnce] }),
      snapshot({ items: [] }),
      snapshot({ items: [seenOnce] }),
    ]);

    expect(kinds).toEqual([['activity'], [], []]);
  });

  it('keeps the settled CI of a quiet head quiet', () => {
    const start = snapshot();

    expect(run(start, [snapshot()])).toEqual([[]]);
  });

  it('keeps the last known mergeable state through an UNKNOWN', () => {
    const start = snapshot();

    const result = classify(
      memory(start, baselineCi(start)),
      snapshot({ mergeable: 'UNKNOWN' }),
    );

    expect(result.disclosed.mergeable).toBe('MERGEABLE');
  });

  it('notices a new failure after a settled head is rerun', () => {
    const result = classify(
      memory(snapshot(), {
        a1: {
          failedReported: ['c1'],
          failureNoticed: true,
          settledSignature: 'earlier',
        },
      }),
      snapshot({ rollup: 'FAILURE', failed: ['c1', 'c2'] }),
    );

    expect(result.changes[0]).toMatchObject({
      kind: 'ci_failure',
      checks: [{ id: 'c2' }],
    });
    expect(result.ci['a1']?.failedReported).toEqual(['c1', 'c2']);
  });

  it('does not settle a head that has no CI contexts', () => {
    const result = classify(
      memory(snapshot()),
      snapshot({ contexts: 0, rollup: 'SUCCESS' }),
    );

    expect(result.changes).toEqual([]);
  });

  it('reports only unseen activity after the baseline', () => {
    const result = classify(
      memory(snapshot(), baselineCi(snapshot()), ['seen']),
      snapshot({
        items: [
          item('later', 2),
          item('seen', 1),
          item('at', 0),
          item('early', -1),
        ],
      }),
    );

    expect(result.changes).toEqual([
      { kind: 'activity', item: item('later', 2) },
    ]);
    expect(result.seen).toEqual(['seen', 'later']);
  });

  it('reports new activity oldest first', () => {
    const result = classify(
      memory(snapshot(), baselineCi(snapshot())),
      snapshot({ items: [item('second', 5), item('first', 3)] }),
    );

    expect(
      result.changes.map(
        (change) => change.kind === 'activity' && change.item.id,
      ),
    ).toEqual(['first', 'second']);
  });

  it('parses every kind of stored change', () => {
    const changes = [
      { kind: 'ci_failure', head: 'a1', checks: [] },
      { kind: 'ci_settled', head: 'a1', rollup: 'SUCCESS', checks: [] },
      { kind: 'activity', item: item('r1', 1) },
      { kind: 'conflict' },
      { kind: 'closed', state: 'MERGED' },
      { kind: 'gap', reason: 'rate_limit', start: 'a', end: 'b' },
    ];

    expect(changes.map((change) => changeSchema.parse(change))).toEqual(
      changes,
    );
  });
});
