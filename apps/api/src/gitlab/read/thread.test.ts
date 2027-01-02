import {
  GRAPHQL,
  httpFailure,
  readGitlab,
  rendered,
  REST,
} from '../../testing/gitlab-test-io';
import type { JsonObject } from '../../testing/github-test-io';

const ISSUE_URL = 'https://gitlab.com/g/p/-/issues/7';
const MR_URL = 'https://gitlab.com/g/p/-/merge_requests/8';
const ISSUE_API = `${REST}/projects/g%2Fp/issues/7`;
const MR_API = `${REST}/projects/g%2Fp/merge_requests/8`;

const common = {
  description: 'Line one\r\nline two',
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-02T00:00:00Z',
  labels: ['bug', 'p1'],
  author: { username: 'alice' },
};

const issue = JSON.stringify({
  ...common,
  iid: 7,
  title: 'Broken',
  state: 'opened',
  confidential: false,
  web_url: ISSUE_URL,
});

const mergeRequest = JSON.stringify({
  ...common,
  iid: 8,
  title: 'Fix it',
  state: 'merged',
  draft: true,
  source_branch: 'fix',
  target_branch: 'main',
  detailed_merge_status: 'not_open',
  web_url: MR_URL,
});

const note = (id: number, extra: JsonObject = {}) => ({
  id: `gid://gitlab/Note/${id}`,
  url: `${MR_URL}#note_${id}`,
  createdAt: '2026-01-03T00:00:00Z',
  body: `Comment ${id}`,
  internal: false,
  author: { username: 'bob' },
  discussion: {
    id: 'gid://gitlab/Discussion/d1',
    resolvable: false,
    resolved: false,
  },
  ...extra,
});

const notes = (nodes: ReadonlyArray<JsonObject>, endCursor?: string) => ({
  pageInfo: {
    hasNextPage: endCursor !== undefined,
    endCursor: endCursor ?? null,
  },
  nodes,
});

const graphql = (value: JsonObject | null, errors?: JsonObject) =>
  JSON.stringify({ data: { project: { thread: value } }, ...errors });

const count = (value: number) => ({ count: value });

const pipeline = {
  status: 'SUCCESS',
  passed: count(19),
  failed: { count: 1, nodes: [{ name: 'fuzz', allowFailure: true }] },
  pending: count(0),
  canceled: count(0),
  manual: count(0),
  skipped: count(0),
};

const sections = {
  approvedBy: { nodes: [{ username: 'carol' }] },
  reviewers: {
    nodes: [
      {
        username: 'dave',
        mergeRequestInteraction: { reviewState: 'REQUESTED_CHANGES' },
      },
      { username: 'erin', mergeRequestInteraction: null },
    ],
  },
  diffStats: [
    { path: 'src/a.ts', additions: 3, deletions: 1 },
    { path: 'README.md', additions: 0, deletions: 2 },
  ],
  headPipeline: pipeline,
  notes: notes([]),
};

const readMr = (value: JsonObject | null, errors?: JsonObject) =>
  readGitlab(MR_URL, {
    [MR_API]: [mergeRequest],
    [GRAPHQL]: [graphql(value, errors)],
  });

describe('GitLab issues', () => {
  it('renders the metadata, the body, and every comment page', async () => {
    const { outcome, sent } = await readGitlab(ISSUE_URL, {
      [ISSUE_API]: [issue],
      [GRAPHQL]: [
        graphql({ movedTo: null, notes: notes([note(1)], 'c1') }),
        graphql({ notes: notes([note(2)]) }),
      ],
    });

    const { content, notes: omitted, mediaType } = rendered(outcome);

    expect(content).toBe(
      [
        '# Issue #7: Broken',
        '',
        'State: opened',
        'Author: alice',
        'Created: 2026-01-01T00:00:00Z',
        'Updated: 2026-01-02T00:00:00Z',
        'Labels: bug, p1',
        `URL: ${ISSUE_URL}`,
        '',
        '## Body',
        '',
        'Line one\nline two',
        '',
        '## Comments (2)',
        ...[1, 2].flatMap((id) => [
          '',
          '### bob · 2026-01-03T00:00:00Z',
          '',
          `ID: ${id}`,
          'Thread: d1',
          `URL: ${MR_URL}#note_${id}`,
          '',
          `Comment ${id}`,
        ]),
      ].join('\n'),
    );
    expect(omitted).toEqual([]);
    expect(mediaType).toBe('text/markdown');
    expect(sent.map(({ variables }) => variables.after)).toEqual([
      undefined,
      null,
      'c1',
    ]);
    expect(sent[1]?.query).toContain('filter: ONLY_COMMENTS');
    expect(sent.every(({ init }) => init?.authorization === undefined)).toBe(
      true,
    );
  });

  it('marks a confidential issue, an internal note, and a moved issue', async () => {
    const { outcome } = await readGitlab(ISSUE_URL, {
      [ISSUE_API]: [
        issue.replace('"confidential":false', '"confidential":true'),
      ],
      [GRAPHQL]: [
        graphql({
          movedTo: { webUrl: 'https://gitlab.com/g/q/-/work_items/1' },
          notes: notes([
            note(1, {
              internal: true,
              author: null,
              discussion: null,
              body: ' ',
            }),
          ]),
        }),
      ],
    });

    const { content } = rendered(outcome);

    expect(content).toContain('Confidential: yes');
    expect(content).toContain(
      'Moved to: https://gitlab.com/g/q/-/work_items/1',
    );
    expect(content).toContain('Internal: yes');
    expect(content).toContain('### unknown ·');
    expect(content).not.toContain('Thread:');
    expect(content).toContain('No comment body.');
  });

  it('keeps the loaded comments when a later page fails', async () => {
    const { outcome } = await readGitlab(ISSUE_URL, {
      [ISSUE_API]: [issue],
      [GRAPHQL]: [
        graphql({ movedTo: null, notes: notes([note(1)], 'c1') }),
        httpFailure(503),
      ],
    });

    expect(rendered(outcome).content).toContain('## Comments (1)');
    expect(rendered(outcome).notes).toEqual(['comments omitted: status']);
  });

  it.each([
    [404, 'status'],
    [429, 'rate_limit'],
  ])('fails when the first request answers %s', async (status, failure) => {
    const { outcome, sent } = await readGitlab(ISSUE_URL, {
      [ISSUE_API]: [httpFailure(status)],
    });

    expect(outcome).toEqual({ kind: 'failed', failure });
    expect(sent).toHaveLength(1);
  });

  it('fails an answer that is not an issue as parse', async () => {
    const { outcome } = await readGitlab(ISSUE_URL, {
      [ISSUE_API]: ['{"iid":7}'],
    });

    expect(outcome).toEqual({ kind: 'failed', failure: 'parse' });
  });

  it('ends the read when the caller aborts a later request', async () => {
    const abort = { type: 'aborted', message: 'The call was aborted.' };

    const { outcome } = await readGitlab(ISSUE_URL, {
      [ISSUE_API]: [issue],
      [GRAPHQL]: [abort],
    });

    expect(outcome).toMatchObject({ kind: 'failed', fatal: abort });
  });

  it('renders what arrived when the call deadline passes', async () => {
    const { outcome } = await readGitlab(ISSUE_URL, {
      [ISSUE_API]: [issue],
      [GRAPHQL]: [{ type: 'call_timeout', message: 'The call timed out.' }],
    });

    expect(rendered(outcome).content).toContain('Line one');
    expect(rendered(outcome).notes).toHaveLength(1);
  });
});

describe('GitLab merge requests', () => {
  it('renders the metadata, files, reviews, checks, and threads', async () => {
    const { outcome } = await readMr({
      ...sections,
      notes: notes([
        note(1, {
          discussion: {
            id: 'gid://gitlab/Discussion/d1',
            resolvable: true,
            resolved: true,
          },
          position: {
            newPath: 'src/a.ts',
            oldPath: 'src/a.ts',
            newLine: 5,
            oldLine: null,
          },
        }),
      ]),
    });

    const { content, notes: omitted } = rendered(outcome);

    expect(content).toBe(
      [
        '# Merge Request !8: Fix it',
        '',
        'State: merged',
        'Draft: true',
        'Author: alice',
        'Source: fix',
        'Target: main',
        'Reviews: 1 approved (carol), 1 changes requested (dave)',
        'Merge status: not_open',
        'Checks: success, 19 passed, 1 allowed to fail (fuzz)',
        'Created: 2026-01-01T00:00:00Z',
        'Updated: 2026-01-02T00:00:00Z',
        'Labels: bug, p1',
        `URL: ${MR_URL}`,
        `Diff: ${MR_URL}.diff`,
        '',
        '## Body',
        '',
        'Line one\nline two',
        '',
        '## Files (2)',
        '- src/a.ts (+3 -1)',
        '- README.md (+0 -2)',
        '',
        '## Comments (1)',
        '',
        '### bob · 2026-01-03T00:00:00Z',
        '',
        'ID: 1',
        'Thread: d1',
        'Location: src/a.ts:5',
        'Resolved: yes',
        `URL: ${MR_URL}#note_1`,
        '',
        'Comment 1',
      ].join('\n'),
    );
    expect(omitted).toEqual([]);
  });

  it.each([
    [{ newPath: 'b', oldPath: 'a', newLine: null, oldLine: 3 }, 'a:3'],
    [{ newPath: 'b', oldPath: 'a', newLine: null, oldLine: null }, 'b'],
    [{ newPath: null, oldPath: null, newLine: null, oldLine: null }, undefined],
  ])('places a comment at %j', async (position, location) => {
    const { outcome } = await readMr({
      ...sections,
      notes: notes([note(1, { position })]),
    });

    expect(/^Location: (.*)$/mu.exec(rendered(outcome).content)?.[1]).toBe(
      location,
    );
  });

  it('counts each kind of job and leaves out retried ones', async () => {
    const { outcome, sent } = await readMr({
      ...sections,
      headPipeline: {
        status: 'FAILED',
        passed: count(21),
        failed: {
          count: 103,
          nodes: [
            { name: 'lint', allowFailure: false },
            { name: null, allowFailure: false },
            { name: 'fuzz', allowFailure: true },
          ],
        },
        pending: count(1),
        canceled: count(2),
        manual: count(17),
        skipped: count(3),
      },
    });

    expect(rendered(outcome).content).toContain(
      'Checks: failed, 21 passed, 2 failed (lint, unnamed), 1 allowed to fail (fuzz), 100 failed and not listed, 1 pending, 2 canceled, 17 manual, 3 skipped\n',
    );
    expect(sent[1]?.query.match(/jobs\(/gu)).toHaveLength(6);
    expect(sent[1]?.query.match(/jobs\(retried: false/gu)).toHaveLength(6);
  });

  it('says none for no pipeline and no review', async () => {
    const { outcome } = await readMr({
      ...sections,
      approvedBy: { nodes: [] },
      reviewers: { nodes: [] },
      headPipeline: null,
    });

    expect(rendered(outcome).content).toContain('Checks: none\n');
    expect(rendered(outcome).content).toContain('Reviews: none\n');
    expect(rendered(outcome).notes).toEqual([]);
  });

  it('tells a pipeline that failed to load from no pipeline', async () => {
    const { outcome } = await readMr(
      { ...sections, headPipeline: null },
      { errors: [{ path: ['project', 'thread', 'headPipeline'] }] },
    );

    expect(rendered(outcome).content).toContain('Checks: unavailable\n');
    expect(rendered(outcome).notes).toEqual(['checks omitted: parse']);
  });

  it('keeps the body and notes each section when GraphQL is limited', async () => {
    const { outcome } = await readGitlab(MR_URL, {
      [MR_API]: [mergeRequest],
      [GRAPHQL]: [httpFailure(429, { reset: '4102444800' })],
    });

    const { content, notes: omitted } = rendered(outcome);

    expect(content).toContain('Line one');
    expect(content).toContain('Reviews: unavailable\n');
    expect(content).toContain('Checks: unavailable\n');
    expect(content).not.toContain('## Files');
    expect(omitted).toEqual(
      ['reviews', 'files', 'checks', 'comments'].map(
        (name) =>
          `${name} omitted: rate_limit, resets 2100-01-01T00:00:00.000Z`,
      ),
    );
  });

  it('notes every section when GraphQL hides the merge request', async () => {
    const { outcome } = await readMr(null);

    expect(rendered(outcome).notes).toEqual([
      'reviews omitted: parse',
      'files omitted: parse',
      'checks omitted: parse',
      'comments omitted: parse',
    ]);
  });
});
