import { parseGitlabUrl } from './url';

const parse = (text: string) => parseGitlabUrl(new URL(text));
const P = 'https://gitlab.com/g/sub/p';

describe('parseGitlabUrl', () => {
  it.each([
    [P, { kind: 'project' }],
    [`${P}/`, { kind: 'project' }],
    [`${P}/-/issues/7`, { kind: 'issue', number: 7 }],
    [`${P}/-/work_items/7#note_1`, { kind: 'issue', number: 7 }],
    [`${P}/-/merge_requests/8`, { kind: 'merge-request', number: 8 }],
    [`${P}/merge_requests/8`, { kind: 'merge-request', number: 8 }],
    [`${P}/issues/7`, { kind: 'issue', number: 7 }],
    [
      `${P}/-/blob/main/src/a%20b.ts`,
      { kind: 'blob', segments: ['main', 'src', 'a b.ts'], refType: undefined },
    ],
    [
      `${P}/-/tree/v1/?ref_type=tags`,
      { kind: 'tree', segments: ['v1'], refType: 'tags' },
    ],
    [`${P}/-/commit/27dbb258`, { kind: 'commit', sha: '27dbb258' }],
    [`${P}/-/releases`, { kind: 'release-list' }],
    [`${P}/-/releases/v1%2F2`, { kind: 'release', tag: 'v1/2' }],
    [`${P}/-/releases/permalink/latest`, { kind: 'latest-release' }],
    [`${P}/-/jobs/19440424551`, { kind: 'job', job: '19440424551' }],
  ])('claims %s', (text, target) => {
    expect(parse(text)).toEqual({ project: 'g/sub/p', ...target });
  });

  it.each([
    'http://gitlab.com/g/p',
    'https://gitlab.com:8443/g/p',
    'https://user@gitlab.com/g/p',
    'https://user:secret@gitlab.com/g/p',
    'https://gitlab.example.com/g/p',
    'https://www.gitlab.com/g/p',
    'https://gitlab.com/',
    'https://gitlab.com/g',
    'https://gitlab.com/explore/projects',
    'https://gitlab.com/Groups/g',
    'https://gitlab.com/g/p.git',
    'https://gitlab.com/g/p.atom',
    'https://gitlab.com/g/-/merge_requests/8',
    `https://gitlab.com/${'g/'.repeat(21)}p`,
    // Live pages from before `/-/`, which are not nested projects.
    'https://gitlab.com/g/p/tree/main',
    'https://gitlab.com/g/p/blob/main/README.md',
    'https://gitlab.com/g/p/issues',
    'https://gitlab.com/g/p/pipelines/9',
    'https://gitlab.com/g/p/wikis/home',
    `${P}/-/merge_requests`,
    `${P}/-/merge_requests/0`,
    `${P}/-/merge_requests/8/diffs`,
    `${P}/-/merge_requests/8.diff`,
    `${P}/-/issues/new`,
    `${P}/-/pipelines/9`,
    `${P}/-/wikis/home`,
    `${P}/-/commit/main`,
    `${P}/-/commit/27dbb258/pipelines`,
    `${P}/-/tree`,
    `${P}/-/blob/main`,
    `${P}/-/blob/main/`,
    `${P}/-/blob/main/%2e%2e%2fsecret`,
    `${P}/-/blob/main/a%00b`,
    `${P}/-/blob/main/a%5Cb`,
    `${P}/-/blob/main/%zz`,
    `${P}/-/releases?after=abc`,
    `${P}/-/releases/v1/evidences`,
    `${P}/-/releases/%zz`,
    `${P}/-/jobs/12/raw`,
    `${P}/-/jobs/x`,
    `${P}/-/`,
  ])('leaves %s to the generic ladder', (text) => {
    expect(parse(text)).toBeUndefined();
  });

  it('accepts the deepest project GitLab allows', () => {
    expect(parse(`https://gitlab.com/${'g/'.repeat(20)}p`)?.kind).toBe(
      'project',
    );
  });
});
