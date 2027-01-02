import type { JsonObject } from '../testing/github-test-io';
import {
  scriptedGithubApi,
  type ApiReply,
  type GraphqlCall,
} from '../testing/github-pull-request-api';
import { compileToolPermissionMap } from '../tools/permissions';
import type { AdmitAddress } from '../web/admission';
import { gitlabBackoff } from './api/client';
import {
  readMergeRequestStatuses,
  type MergeRequestStatus,
} from './merge-request-status';

const mr = (project: string, n: number) =>
  `https://gitlab.com/${project}/-/merge_requests/${n}`;

const node = (project: string, iid: string, extra: JsonObject = {}) => ({
  iid,
  title: `Title ${iid}`,
  webUrl: mr(project, Number(iid)),
  state: 'opened',
  draft: false,
  diffStatsSummary: { additions: 10, deletions: 2 },
  headPipeline: {
    status: 'SUCCESS',
    passed: { count: 21 },
    total: { count: 23 },
  },
  ...extra,
});

/** Every project field holds the merge requests its variables name. */
const answer =
  (extra: JsonObject = {}) =>
  ({ variables }: GraphqlCall): ApiReply => ({
    data: Object.fromEntries(
      Object.entries(variables)
        .filter(([name]) => name.startsWith('p'))
        .map(([name, project]) => {
          const numbers = variables[`n${name.slice(1)}`];

          return [
            name,
            {
              mergeRequests: {
                nodes: (Array.isArray(numbers) ? numbers : []).map((iid) =>
                  node(String(project), iid, extra),
                ),
              },
            },
          ];
        }),
    ),
  });

function setup(respond: (call: GraphqlCall) => ApiReply = answer()) {
  const api = scriptedGithubApi(respond);
  const failures: Array<readonly [string, number]> = [];
  const admissions: Array<AdmitAddress> = [];
  const origins: Array<string> = [];

  return {
    api,
    failures,
    admissions,
    origins,
    read: (urls: ReadonlyArray<string>, token?: string) =>
      readMergeRequestStatuses(urls, {
        token,
        userAgent: 'test',
        permissionPolicy: compileToolPermissionMap(
          { read: { allow: true } },
          'merge-request-status-test',
        ),
        createFetch: (options) => {
          origins.push(options.origin);
          admissions.push(options.admitAddress);

          return api.createFetch();
        },
        onFailure: ({ type }, links) => failures.push([type, links]),
      }),
  };
}

afterEach(() => {
  gitlabBackoff.reset();
});

describe('readMergeRequestStatuses', () => {
  it('reads the merge requests of one project together, in link order', async () => {
    const { api, origins, admissions, read } = setup();
    const statuses = await read([mr('g/p', 8), mr('G/P', 7)]);

    expect(statuses[0]).toEqual({
      url: mr('g/p', 8),
      title: 'Title 8',
      number: 8,
      state: 'OPEN',
      isDraft: false,
      additions: 10,
      deletions: 2,
      ci: { state: 'SUCCESS', total: 23, passed: 21 },
    } satisfies MergeRequestStatus);
    expect(statuses[1]?.number).toBe(7);
    expect(api.calls).toHaveLength(1);
    expect(api.calls[0]?.variables).toEqual({ p0: 'g/p', n0: ['8', '7'] });
    expect(api.calls[0]?.query).toContain(
      'query($p0: ID!, $n0: [String!]) { p0: project(fullPath: $p0) { mergeRequests(iids: $n0, first: 2) { nodes { ...Status } } } } fragment Status',
    );
    expect(origins).toEqual(['https://gitlab.com']);
    expect(
      admissions[0]?.('172.65.251.78', 'https://gitlab.com/api/graphql'),
    ).toBe(true);
    expect(api.requests[0]).toEqual({
      url: 'https://gitlab.com/api/graphql',
      authorization: undefined,
    });
  });

  it('sends the token to gitlab.com when one is set', async () => {
    const { api, read } = setup();
    await read([mr('g/p', 7)], 'glpat-1');

    expect(api.requests[0]?.authorization).toEqual({
      origin: 'https://gitlab.com',
      value: 'Bearer glpat-1',
    });
  });

  it('puts at most five projects in one request, each with its own page size', async () => {
    const { api, read } = setup();

    const urls = [1, 2, 3, 4, 5, 6].flatMap((project) =>
      [1, 2].map((n) => mr(`g/p${project}`, n)),
    );

    const statuses = await read(urls);

    expect(
      api.calls.map(({ query }) => query.match(/first: 2/gu)?.length),
    ).toEqual([5, 1]);
    expect(statuses.map((status) => status?.url)).toEqual(urls);
  });

  it('keeps the statuses of another request when one fails', async () => {
    const { failures, read } = setup((call) =>
      call.variables.p0 === 'g/p1'
        ? { type: 'http_status', message: 'HTTP 503', httpStatus: 503 }
        : answer()(call),
    );

    const statuses = await read(
      [1, 2, 3, 4, 5, 6].map((project) => mr(`g/p${project}`, 1)),
    );

    expect(statuses.map((status) => status?.number)).toEqual([
      ...Array.from({ length: 5 }, () => undefined),
      1,
    ]);
    expect(failures).toEqual([['http_status', 5]]);
  });

  it.each([
    ['locked', 'OPEN'],
    ['closed', 'CLOSED'],
    ['merged', 'MERGED'],
  ])('shows the state %s as %s', async (state, shown) => {
    const { read } = setup(answer({ state, draft: true }));

    expect((await read([mr('g/p', 7)]))[0]).toMatchObject({
      state: shown,
      isDraft: true,
    });
  });

  it.each([
    ['SUCCESS', 'SUCCESS'],
    ['FAILED', 'FAILURE'],
    ['CANCELED', 'FAILURE'],
    ['CANCELING', 'FAILURE'],
    ['RUNNING', 'PENDING'],
    ['MANUAL', 'PENDING'],
  ])('shows the pipeline %s as %s', async (status, state) => {
    const { read } = setup(
      answer({
        headPipeline: { status, passed: { count: 1 }, total: { count: 2 } },
      }),
    );

    expect((await read([mr('g/p', 7)]))[0]?.ci).toEqual({
      state,
      total: 2,
      passed: 1,
    });
  });

  it.each([
    ['no pipeline', { headPipeline: null }],
    [
      'a skipped pipeline',
      {
        headPipeline: {
          status: 'SKIPPED',
          passed: { count: 0 },
          total: { count: 0 },
        },
      },
    ],
  ])('shows no CI for %s', async (_name, extra) => {
    const { read } = setup(answer({ ...extra, diffStatsSummary: null }));

    expect((await read([mr('g/p', 7)]))[0]).toMatchObject({
      ci: null,
      additions: 0,
      deletions: 0,
    });
  });

  it('shows no status for a hidden project, a missing number, or another shape', async () => {
    const { read } = setup(() => ({
      data: {
        p0: null,
        p1: { mergeRequests: { nodes: [] } },
        p2: { mergeRequests: { nodes: [{ iid: '1' }, node('g/c', '2')] } },
      },
    }));

    const statuses = await read([
      mr('g/a', 1),
      mr('g/b', 1),
      mr('g/c', 1),
      mr('g/c', 2),
    ]);

    expect(statuses.map((status) => status?.number)).toEqual([
      undefined,
      undefined,
      undefined,
      2,
    ]);
  });

  it('sends nothing during a rate limit wait', async () => {
    const { api, failures, read } = setup(() => ({
      type: 'http_status',
      message: 'HTTP 429',
      httpStatus: 429,
    }));

    await read([mr('g/p', 7)]);
    expect(await read([mr('g/p', 7)])).toEqual([undefined]);
    expect(api.calls).toHaveLength(1);
    expect(failures).toHaveLength(2);
  });

  it('refuses a URL that is not a merge request before any request', async () => {
    const { api, read } = setup();
    const url = 'https://gitlab.com/g/p/-/issues/7';

    await expect(read([url])).rejects.toThrow(
      `Not a stored merge request link: ${url}`,
    );
    expect(api.calls).toHaveLength(0);
  });
});
