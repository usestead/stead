import {
  GRAPHQL,
  httpFailure,
  readGitlab,
  rendered,
  REST,
} from '../../testing/gitlab-test-io';
import type { JsonObject } from '../../testing/github-test-io';

const WEB = 'https://gitlab.com/g/p';
const API = `${REST}/projects/g%2Fp`;

const file = (text: string | Buffer, extra: JsonObject = {}) =>
  JSON.stringify({
    size: Buffer.byteLength(text),
    encoding: 'base64',
    content: Buffer.from(text).toString('base64'),
    ...extra,
  });

const fileApi = (path: string, ref: string) =>
  `${API}/repository/files/${encodeURIComponent(path)}?ref=${encodeURIComponent(ref)}`;

const treeApi = (ref: string, path: string, page = 1) =>
  `${API}/repository/tree?ref=${encodeURIComponent(ref)}&path=${encodeURIComponent(path)}&per_page=100&page=${page}`;

const refsApi = (kind: 'branches' | 'tags', search: string, page = 1) =>
  `${API}/repository/${kind}?${new URLSearchParams({ search, per_page: '100', page: String(page) })}`;

const names = (...values: ReadonlyArray<string>) =>
  JSON.stringify(values.map((name) => ({ name })));

const blobs = (count: number, prefix = 'f') =>
  Array.from({ length: count }, (_value, index) => ({
    name: `${prefix}${index}`,
    type: 'blob',
    mode: '100644',
  }));

describe('GitLab files', () => {
  it('returns the source as it is, labeled by its extension', async () => {
    const { outcome, sent } = await readGitlab(`${WEB}/-/blob/main/src/a.ts`, {
      [fileApi('src/a.ts', 'main')]: [file('one\ntwo\n')],
    });

    expect(rendered(outcome).content).toBe('one\ntwo\n');
    expect(rendered(outcome).mediaType).toBeUndefined();
    expect(sent).toHaveLength(1);
  });

  it('labels a Markdown file', async () => {
    const { outcome } = await readGitlab(`${WEB}/-/blob/main/docs/a.md`, {
      [fileApi('docs/a.md', 'main')]: [file('# A')],
    });

    expect(rendered(outcome).mediaType).toBe('text/markdown');
  });

  it('selects the branch that ref_type names', async () => {
    const { outcome } = await readGitlab(
      `${WEB}/-/blob/v1/a.md?ref_type=heads`,
      { [fileApi('a.md', 'refs/heads/v1')]: [file('branch')] },
    );

    expect(rendered(outcome).content).toBe('branch');
  });

  it('finds a branch whose name has a slash', async () => {
    const { outcome } = await readGitlab(`${WEB}/-/blob/fix/cache/src/a.ts`, {
      [fileApi('cache/src/a.ts', 'fix')]: [httpFailure(404)],
      [refsApi('branches', '^fix/cache')]: [
        names('fix/cache-old', 'fix/cache', 'fix/cache/src-old'),
      ],
      [fileApi('src/a.ts', 'refs/heads/fix/cache')]: [file('found')],
    });

    expect(rendered(outcome).content).toBe('found');
  });

  it('finds a branch past the first page of its prefix', async () => {
    const others = Array.from(
      { length: 100 },
      (_value, index) => `bot/npm/a${index}`,
    );

    const { outcome } = await readGitlab(`${WEB}/-/blob/bot/npm/zod-4/a.ts`, {
      [fileApi('npm/zod-4/a.ts', 'bot')]: [httpFailure(404)],
      [refsApi('branches', '^bot/npm')]: [names(...others)],
      [refsApi('branches', '^bot/npm', 2)]: [names('bot/npm/zod-4')],
      [fileApi('a.ts', 'refs/heads/bot/npm/zod-4')]: [file('found')],
    });

    expect(rendered(outcome).content).toBe('found');
  });

  it('prefers the longest name, then falls back to a tag', async () => {
    const { outcome } = await readGitlab(`${WEB}/-/blob/rel/1/x/a.ts`, {
      [fileApi('1/x/a.ts', 'rel')]: [httpFailure(404)],
      [refsApi('branches', '^rel/1')]: ['[]'],
      [refsApi('tags', '^rel/1')]: [names('rel/1', 'rel/1/x')],
      [fileApi('a.ts', 'refs/tags/rel/1/x')]: [file('tag')],
    });

    expect(rendered(outcome).content).toBe('tag');
  });

  it('looks up only the namespace that ref_type names', async () => {
    const { outcome } = await readGitlab(
      `${WEB}/-/blob/rel/1/a.ts?ref_type=tags`,
      {
        [fileApi('1/a.ts', 'refs/tags/rel')]: [httpFailure(404)],
        [refsApi('tags', '^rel/1')]: [names('rel/1')],
        [fileApi('a.ts', 'refs/tags/rel/1')]: [file('tag')],
      },
    );

    expect(rendered(outcome).content).toBe('tag');
  });

  it('fails with the first status when no ref matches', async () => {
    const { outcome } = await readGitlab(`${WEB}/-/blob/main/nope.ts`, {
      [fileApi('nope.ts', 'main')]: [httpFailure(404)],
      [refsApi('branches', '^main/nope.ts')]: ['[]'],
      [refsApi('tags', '^main/nope.ts')]: ['[]'],
    });

    expect(outcome).toEqual({ kind: 'failed', failure: 'status' });
  });

  it('fails with the lookup failure', async () => {
    const { outcome } = await readGitlab(`${WEB}/-/blob/main/nope.ts`, {
      [fileApi('nope.ts', 'main')]: [httpFailure(404)],
      [refsApi('branches', '^main/nope.ts')]: [httpFailure(429)],
    });

    expect(outcome).toEqual({ kind: 'failed', failure: 'rate_limit' });
  });

  it.each([
    ['a full commit id', 'a'.repeat(40), 404],
    ['a refusal that is not a miss', 'main', 401],
  ])('looks up no ref after %s', async (_name, ref, status) => {
    const { outcome, sent } = await readGitlab(`${WEB}/-/blob/${ref}/a/b.ts`, {
      [fileApi('a/b.ts', ref)]: [httpFailure(status)],
    });

    expect(outcome).toEqual({ kind: 'failed', failure: 'status' });
    expect(sent).toHaveLength(1);
  });

  it.each([
    ['NUL bytes', file(Buffer.from([65, 0, 66])), 'binary'],
    ['invalid UTF-8', file(Buffer.from([0xff, 0xfe])), 'binary'],
    ['another encoding', file('a', { encoding: 'text' }), 'binary'],
    ['content that is not the whole file', file('a', { size: 9 }), 'binary'],
    ['a large file', file('a', { size: 5_242_881 }), 'too_large'],
    ['another shape', '{}', 'parse'],
  ])('fails %s', async (_name, body, failure) => {
    const { outcome } = await readGitlab(`${WEB}/-/blob/main/a.bin`, {
      [fileApi('a.bin', 'main')]: [body],
    });

    expect(outcome).toEqual({ kind: 'failed', failure });
  });

  it('reads an empty file', async () => {
    const { outcome } = await readGitlab(`${WEB}/-/blob/main/a.txt`, {
      [fileApi('a.txt', 'main')]: [file('')],
    });

    expect(rendered(outcome).content).toBe('');
  });

  it('does not follow a renamed project', async () => {
    const { outcome, sent } = await readGitlab(`${WEB}/-/blob/main/a.ts`, {
      [fileApi('a.ts', 'main')]: [httpFailure(301)],
    });

    expect(outcome).toEqual({ kind: 'failed', failure: 'status' });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.init?.followRedirects).toBe(false);
  });
});

describe('GitLab directories', () => {
  it('lists every page of the level with host markers', async () => {
    const { outcome } = await readGitlab(`${WEB}/-/tree/main/src`, {
      [treeApi('main', 'src')]: [JSON.stringify(blobs(100))],
      [treeApi('main', 'src', 2)]: [
        JSON.stringify([
          { name: 'dir', type: 'tree', mode: '040000' },
          { name: 'link', type: 'blob', mode: '120000' },
          { name: 'sub', type: 'commit', mode: '160000' },
        ]),
      ],
    });

    const { directory, notes } = rendered(outcome);

    expect(directory?.displayPath).toBe(`${WEB}/-/tree/main/src`);
    expect(directory?.entries).toHaveLength(103);
    expect(directory?.entries.slice(99)).toEqual([
      { name: 'f99', kind: 'file' },
      { name: 'dir', kind: 'directory' },
      { name: 'link', kind: 'symlink' },
      { name: 'sub', kind: 'special' },
    ]);
    expect(notes).toEqual([]);
  });

  it('notes the entries of a page that fails', async () => {
    const { outcome } = await readGitlab(`${WEB}/-/tree/main`, {
      [treeApi('main', '')]: [JSON.stringify(blobs(100))],
      [treeApi('main', '', 2)]: [httpFailure(500)],
    });

    expect(rendered(outcome).directory?.entries).toHaveLength(100);
    expect(rendered(outcome).notes).toEqual(['entries omitted: status']);
  });

  it('fails a directory that does not exist', async () => {
    const { outcome } = await readGitlab(`${WEB}/-/tree/main`, {
      [treeApi('main', '')]: [httpFailure(404)],
    });

    expect(outcome).toEqual({ kind: 'failed', failure: 'status' });
  });
});

describe('GitLab project pages', () => {
  const project = (extra: JsonObject = {}) =>
    JSON.stringify({
      description: 'A tool',
      default_branch: 'main',
      visibility: 'public',
      readme_url: `${WEB}/-/blob/main/docs/READ%20ME.md`,
      web_url: WEB,
      ...extra,
    });

  it('renders the metadata, the root, and the README', async () => {
    const { outcome } = await readGitlab(WEB, {
      [API]: [project()],
      [treeApi('main', '')]: [
        '[{"name":"src","type":"tree","mode":"040000"},{"name":"a.ts","type":"blob","mode":"100644"}]',
      ],
      [fileApi('docs/READ ME.md', 'main')]: [file('# Hello')],
    });

    expect(rendered(outcome).content).toBe(
      [
        'Description: A tool',
        'Default branch: main',
        'Visibility: public',
        '',
        WEB,
        '  - src/',
        '  - a.ts',
        '',
        '## README',
        '',
        '# Hello',
      ].join('\n'),
    );
  });

  it('renders an empty project from its metadata alone', async () => {
    const { outcome, sent } = await readGitlab(WEB, {
      [API]: [
        project({ description: null, default_branch: null, readme_url: null }),
      ],
    });

    expect(rendered(outcome).content).toBe(
      'Description: none\nDefault branch: none\nVisibility: public',
    );
    expect(sent).toHaveLength(1);
  });

  it('notes a listing and a README that do not arrive', async () => {
    const { outcome } = await readGitlab(WEB, {
      [API]: [project()],
      [treeApi('main', '')]: [httpFailure(500)],
      [fileApi('docs/READ ME.md', 'main')]: [httpFailure(404)],
    });

    expect(rendered(outcome).notes).toEqual([
      'tree omitted: status',
      'README omitted: status',
    ]);
  });

  it('notes a binary README', async () => {
    const { outcome } = await readGitlab(WEB, {
      [API]: [project()],
      [treeApi('main', '')]: ['[]'],
      [fileApi('docs/READ ME.md', 'main')]: [file(Buffer.from([0]))],
    });

    expect(rendered(outcome).notes).toEqual(['README omitted: binary']);
  });

  it('omits a root above the entry limit and keeps the README', async () => {
    const pages = Object.fromEntries(
      Array.from({ length: 101 }, (_value, index) => [
        treeApi('main', '', index + 1),
        [JSON.stringify(blobs(100, `p${index}-`))],
      ]),
    );

    const { outcome } = await readGitlab(WEB, {
      [API]: [project()],
      ...pages,
      [fileApi('docs/READ ME.md', 'main')]: [file('# Hello')],
    });

    expect(rendered(outcome).content).toContain('## README');
    expect(rendered(outcome).content).not.toContain('p0-');
    expect(rendered(outcome).notes).toEqual(['tree omitted: too_large']);
  });

  it('fails a subgroup, which is not a project', async () => {
    const { outcome } = await readGitlab(WEB, { [API]: [httpFailure(404)] });

    expect(outcome).toEqual({ kind: 'failed', failure: 'status' });
  });
});

describe('GitLab commits', () => {
  const SHA = 'c'.repeat(40);
  const COMMIT = `${API}/repository/commits/${SHA}`;
  const URL_ = `${WEB}/-/commit/${SHA}`;

  const commit = JSON.stringify({
    id: SHA,
    message: 'Fix\n\nBody\n',
    author_name: 'Alice',
    authored_date: '2026-01-01T00:00:00Z',
    web_url: URL_,
  });

  const changed = (extra: JsonObject) => ({
    old_path: 'a.ts',
    new_path: 'a.ts',
    new_file: false,
    renamed_file: false,
    deleted_file: false,
    diff: '@@ -1,2 +1,2 @@\n same\n-old\n+new\n+more\n',
    ...extra,
  });

  it('renders the files with counts and no patch', async () => {
    const { outcome } = await readGitlab(URL_, {
      [COMMIT]: [commit],
      [`${COMMIT}/diff?per_page=100&page=1`]: [
        JSON.stringify([
          changed({}),
          changed({ new_file: true, new_path: 'b.ts' }),
          changed({ deleted_file: true, diff: '-x\n' }),
          changed({ renamed_file: true, new_path: 'c.ts', diff: '' }),
          changed({ new_path: 'big', diff: '', too_large: true }),
          changed({ new_path: 'big2', diff: '', collapsed: true }),
        ]),
      ],
    });

    expect(rendered(outcome).content).toBe(
      [
        `# Commit ${SHA}`,
        '',
        'Fix\n\nBody',
        '',
        'Author: Alice',
        'Date: 2026-01-01T00:00:00Z',
        `URL: ${URL_}`,
        `Diff: ${URL_}.diff`,
        '',
        '## Files (6)',
        '- a.ts (modified, +2 -1)',
        '- b.ts (added, +2 -1)',
        '- a.ts (removed, +0 -1)',
        '- c.ts (renamed, +0 -0) (renamed from a.ts)',
        '- big (modified, counts unavailable)',
        '- big2 (modified, counts unavailable)',
      ].join('\n'),
    );
  });

  it('loads later pages and notes one that fails', async () => {
    const page = JSON.stringify(Array.from({ length: 100 }, () => changed({})));

    const { outcome } = await readGitlab(URL_, {
      [COMMIT]: [commit],
      [`${COMMIT}/diff?per_page=100&page=1`]: [page],
      [`${COMMIT}/diff?per_page=100&page=2`]: [httpFailure(500)],
    });

    expect(rendered(outcome).content).toContain('## Files (100)');
    expect(rendered(outcome).notes).toEqual(['files omitted: status']);
  });

  it('marks a list at the file limit', async () => {
    const page = JSON.stringify(Array.from({ length: 100 }, () => changed({})));

    const { outcome, sent } = await readGitlab(URL_, {
      [COMMIT]: [commit],
      ...Object.fromEntries(
        Array.from({ length: 30 }, (_value, index) => [
          `${COMMIT}/diff?per_page=100&page=${index + 1}`,
          [page],
        ]),
      ),
    });

    expect(sent).toHaveLength(31);
    expect(rendered(outcome).notes).toEqual(['files omitted: too_large']);
  });
});

describe('GitLab releases', () => {
  const release = (tag: string, extra: JsonObject = {}) => ({
    tag_name: tag,
    name: `Release ${tag}`,
    description: 'Notes',
    created_at: '2026-01-01T00:00:00Z',
    released_at: '2026-01-02T00:00:00Z',
    upcoming_release: false,
    author: { username: 'alice' },
    assets: {
      links: [{ name: 'binary', url: 'https://example.test/b' }],
      sources: [{ format: 'zip', url: `${WEB}/-/archive/${tag}.zip` }],
    },
    _links: { self: `${WEB}/-/releases/${tag}` },
    ...extra,
  });

  it('renders one release by its tag', async () => {
    const { outcome } = await readGitlab(`${WEB}/-/releases/v1%2F2`, {
      [`${API}/releases/v1%2F2`]: [JSON.stringify(release('v1/2'))],
    });

    expect(rendered(outcome).content).toBe(
      [
        '# Release v1/2',
        '',
        'Name: Release v1/2',
        'Author: alice',
        'Created: 2026-01-01T00:00:00Z',
        'Released: 2026-01-02T00:00:00Z',
        `URL: ${WEB}/-/releases/v1/2`,
        '',
        '## Assets (2)',
        '- binary: https://example.test/b',
        `- Source (zip): ${WEB}/-/archive/v1/2.zip`,
        '',
        '## Notes',
        '',
        'Notes',
      ].join('\n'),
    );
  });

  it('reads the latest release from the head of the list', async () => {
    const { outcome } = await readGitlab(`${WEB}/-/releases/permalink/latest`, {
      [`${API}/releases?per_page=1`]: [
        JSON.stringify([
          release('v9', {
            upcoming_release: true,
            description: null,
            author: null,
            assets: {},
            _links: {},
          }),
        ]),
      ],
    });

    const { content } = rendered(outcome);
    expect(content).toContain('# Release v9');
    expect(content).toContain('Upcoming: yes');
    expect(content).toContain('## Assets (0)');
    expect(content).toContain('No release notes.');
  });

  it('lists the newest releases one level lower', async () => {
    const { outcome } = await readGitlab(`${WEB}/-/releases`, {
      [`${API}/releases?per_page=30`]: [
        JSON.stringify([release('v2'), release('v1')]),
      ],
    });

    const { content } = rendered(outcome);
    expect(content.match(/^#{1,3} .*$/gmu)).toEqual([
      '# Releases of g/p',
      '## Release v2',
      '### Assets (2)',
      '### Notes',
      '## Release v1',
      '### Assets (2)',
      '### Notes',
    ]);
  });

  it.each([
    [`${WEB}/-/releases`, `${API}/releases?per_page=30`, '[]', 'empty'],
    [`${WEB}/-/releases`, `${API}/releases?per_page=30`, '{}', 'parse'],
    [`${WEB}/-/releases/v1`, `${API}/releases/v1`, '{}', 'parse'],
  ])('fails %s answered with %s', async (url, api, body, failure) => {
    const { outcome } = await readGitlab(url, { [api]: [body] });

    expect(outcome).toEqual({ kind: 'failed', failure });
  });
});

describe('GitLab jobs', () => {
  const JOB_URL = `${WEB}/-/jobs/12`;
  const TRACE = `${API}/jobs/12/trace`;

  const job = JSON.stringify({
    data: {
      project: {
        job: {
          name: 'lint',
          status: 'FAILED',
          allowFailure: true,
          failureMessage: 'script failure',
          refName: 'main',
          stage: { name: 'test' },
          createdAt: '2026-01-01T00:00:00Z',
          startedAt: '2026-01-01T00:01:00Z',
          finishedAt: null,
        },
      },
    },
  });

  it('renders a job without its log when no token is set', async () => {
    const { outcome, sent } = await readGitlab(JOB_URL, { [GRAPHQL]: [job] });

    expect(rendered(outcome).content).toBe(
      [
        '# Job 12: lint',
        '',
        'Stage: test',
        'Status: failed',
        'Failure: script failure',
        'Allowed to fail: yes',
        'Ref: main',
        'Created: 2026-01-01T00:00:00Z',
        'Started: 2026-01-01T00:01:00Z',
        `URL: ${JOB_URL}`,
      ].join('\n'),
    );
    expect(rendered(outcome).notes).toEqual(['log omitted: token required']);
    expect(sent[0]?.variables).toEqual({
      project: 'g/p',
      job: 'gid://gitlab/Ci::Build/12',
    });
  });

  it('cleans the log and fences it past its own backticks', async () => {
    const trace = [
      '2026-01-01T00:00:00.123456Z 00O section_start:1700000000:prepare\r\u001b[0K\u001b[36;1mPreparing\u001b[0;m',
      '2026-01-01T00:00:01.000000Z 01E+```fence',
      'plain',
      '',
    ].join('\n');

    const { outcome, sent } = await readGitlab(
      JOB_URL,
      { [GRAPHQL]: [job], [TRACE]: [trace] },
      'glpat-1',
    );

    expect(rendered(outcome).content).toContain(
      '## Log (3 lines)\n\n````text\nPreparing\n```fence\nplain\n````',
    );
    expect(rendered(outcome).notes).toEqual([]);
    expect(sent.every(({ init }) => init?.authorization !== undefined)).toBe(
      true,
    );
  });

  it('shows no lines for a job that has not logged', async () => {
    const { outcome } = await readGitlab(
      JOB_URL,
      { [GRAPHQL]: [job], [TRACE]: ['\n'] },
      'glpat-1',
    );

    expect(rendered(outcome).content).toContain('## Log (0 lines)');
  });

  it('removes a marker with options and keeps text that only looks like one', async () => {
    const { outcome } = await readGitlab(
      JOB_URL,
      {
        [GRAPHQL]: [job],
        [TRACE]: [
          'section_start:17:my_step.1[collapsed=true]\r\u001b[0KStep\nsection_start:17:open',
        ],
      },
      'glpat-1',
    );

    expect(rendered(outcome).content).toContain(
      '```text\nStep\nsection_start:17:open\n```',
    );
  });

  it('cleans a hostile line in linear time', async () => {
    const line = `${'section_start:1:a'.repeat(100_000)}${'`x'.repeat(500_000)}`;
    const started = performance.now();

    const { outcome } = await readGitlab(
      JOB_URL,
      { [GRAPHQL]: [job], [TRACE]: [line] },
      'glpat-1',
    );

    expect(rendered(outcome).content).toContain(line);
    // A quadratic pattern takes about a minute on this input.
    expect(performance.now() - started).toBeLessThan(5000);
  });

  it('keeps the end of a long log', async () => {
    const { outcome } = await readGitlab(
      JOB_URL,
      {
        [GRAPHQL]: [job],
        [TRACE]: [
          Array.from({ length: 450 }, (_value, index) => `l${index}`).join(
            '\n',
          ),
        ],
      },
      'glpat-1',
    );

    const { content, notes } = rendered(outcome);
    expect(content).toContain('```text\nl50\n');
    expect(content).toContain('\nl449\n```');
    expect(notes).toEqual(['log truncated: the last 400 of 450 lines']);
  });

  it('notes a log that does not arrive', async () => {
    const { outcome } = await readGitlab(
      JOB_URL,
      { [GRAPHQL]: [job], [TRACE]: [httpFailure(302)] },
      'glpat-1',
    );

    expect(rendered(outcome).notes).toEqual(['log omitted: status']);
  });

  it.each([
    ['{"data":{"project":null}}', 'status'],
    ['{"data":{"project":{"job":null}}}', 'status'],
    ['{"errors":[]}', 'parse'],
  ])('fails the answer %s as %s', async (body, failure) => {
    const { outcome } = await readGitlab(JOB_URL, { [GRAPHQL]: [body] });

    expect(outcome).toEqual({ kind: 'failed', failure });
  });
});
