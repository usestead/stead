import {
  pullRequestNode,
  scriptedGithubApi,
  type ApiReply,
} from '../testing/github-pull-request-api';
import { compileToolPermissionMap } from '../tools/permissions';
import type { AdmitAddress } from '../web/admission';
import type { WebFetchFailure } from '../web/transport/http-client';
import {
  readPullRequestStatuses,
  type PullRequestStatusDeps,
} from './pull-request-status';

const pr = (n: number) => `https://github.com/usestead/stead/pull/${n}`;

function setup(respond: () => ApiReply) {
  const api = scriptedGithubApi(respond);
  const admissions: Array<AdmitAddress> = [];
  const failures: Array<WebFetchFailure> = [];

  const deps: PullRequestStatusDeps = {
    token: 'secret',
    userAgent: 'test',
    permissionPolicy: compileToolPermissionMap(
      { read: { allow: true } },
      'pull-request-status-test',
    ),
    createFetch: (options) => {
      admissions.push(options.admitAddress);

      return api.createFetch();
    },
    onFailure: (failure) => failures.push(failure),
  };

  return {
    api,
    admissions,
    failures,
    read: (urls: ReadonlyArray<string>) => readPullRequestStatuses(urls, deps),
  };
}

/** One alias holding a pull request with the given head commits. */
const withCommits = (nodes: Array<unknown>): ApiReply => ({
  data: {
    p0: {
      pullRequest: {
        ...pullRequestNode(),
        title: 'T',
        number: 7,
        additions: 1,
        deletions: 1,
        commits: { nodes },
      },
    },
  },
});

describe('readPullRequestStatuses', () => {
  it('sends one aliased query with each target as variables', async () => {
    const { api, read } = setup(() => ({ data: {} }));

    await read([pr(7), pr(8)]);

    const query = api.calls[0]?.query ?? '';

    expect(query).toMatch(
      /^query\(\$o0: String!, \$r0: String!, \$n0: Int!, \$o1: String!, \$r1: String!, \$n1: Int!\) \{ p0: repository\(owner: \$o0, name: \$r0\) \{ pullRequest\(number: \$n0\) \{ url title number state isDraft additions deletions\s/,
    );
    expect(query).toContain(
      ' p1: repository(owner: $o1, name: $r1) { pullRequest(number: $n1) { url title',
    );
    expect(query).toContain('statusCheckRollup { state contexts(first: 1)');
    expect(query).toContain('checkRunCountsByState { state count }');
    expect(query).toMatch(/\} \} \}$/);
  });

  it('counts SUCCESS, NEUTRAL, and SKIPPED check runs and SUCCESS statuses as passed', async () => {
    const { read } = setup(() => ({
      data: {
        p0: {
          pullRequest: {
            ...pullRequestNode({
              rollup: {
                state: 'PENDING',
                checkRuns: [
                  { state: 'SUCCESS', count: 1 },
                  { state: 'NEUTRAL', count: 2 },
                  { state: 'SKIPPED', count: 4 },
                  { state: 'FAILURE', count: 8 },
                ],
                statuses: [
                  { state: 'SUCCESS', count: 16 },
                  { state: 'PENDING', count: 32 },
                  { state: 'NEUTRAL', count: 64 },
                ],
              },
            }),
            title: 'T',
            number: 7,
            additions: 1,
            deletions: 1,
          },
        },
      },
    }));

    const [status] = await read([pr(7)]);

    expect(status?.ci).toEqual({ state: 'PENDING', total: 127, passed: 23 });
  });

  it('reports no CI for a pull request without a head commit', async () => {
    const { read } = setup(() => withCommits([]));

    const [status] = await read([pr(7)]);

    expect(status).toMatchObject({ number: 7, ci: null });
  });

  it('reports a failed request and returns no status', async () => {
    const { failures, read } = setup(() => ({
      type: 'http_status',
      message: 'The server answered HTTP 401.',
      httpStatus: 401,
    }));

    expect(await read([pr(7), pr(8)])).toEqual([undefined, undefined]);
    expect(failures).toEqual([
      expect.objectContaining({ type: 'http_status', httpStatus: 401 }),
    ]);
  });

  it('reports nothing when the request succeeds', async () => {
    const { failures, read } = setup(() => ({ data: {} }));

    await read([pr(7)]);
    expect(failures).toEqual([]);
  });

  it('refuses a URL that is not a pull request before any request', async () => {
    const url = 'https://github.com/usestead/stead/issues/7';
    const { api, read } = setup(() => ({ data: {} }));

    await expect(read([url])).rejects.toThrow(
      `Not a stored pull request link: ${url}`,
    );
    expect(api.calls).toHaveLength(0);
  });

  it('judges resolved addresses by the read group it was given', async () => {
    const { admissions, read } = setup(() => ({ data: {} }));

    await read([pr(7)]);

    expect(admissions).toHaveLength(1);
    expect(
      admissions[0]?.('140.82.112.6', 'https://api.github.com/graphql'),
    ).toBe(true);
  });
});
