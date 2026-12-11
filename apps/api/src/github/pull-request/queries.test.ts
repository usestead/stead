import { createGithubClient } from '../api/client';
import { githubBackoff } from '../rate-limit/backoff';
import {
  pullRequestNode,
  scriptedGithubApi,
  type ApiReply,
} from '../../testing/github-pull-request-api';
import {
  readActivity,
  readFailedChecks,
  readPullRequest,
  readPullRequestNodes,
} from './queries';

function clientFor(respond: Parameters<typeof scriptedGithubApi>[0]) {
  const api = scriptedGithubApi(respond);
  const { fetch } = api.createFetch({ userAgent: 'test' });

  return {
    api,
    client: createGithubClient({
      fetch,
      credential: { key: 'queries-test', token: 'secret' },
    }),
  };
}

beforeEach(() => githubBackoff.reset());

describe('readPullRequest', () => {
  it('returns not_found when the repository has no such pull request', async () => {
    const { client } = clientFor(() => ({
      data: { repository: { pullRequest: null } },
    }));

    await expect(
      readPullRequest(client, { owner: 'a', repo: 'b', number: 1 }),
    ).resolves.toEqual({ kind: 'not_found' });
  });

  it('returns the projection', async () => {
    const { client } = clientFor(() => ({
      data: { repository: { pullRequest: pullRequestNode() } },
    }));

    await expect(
      readPullRequest(client, { owner: 'a', repo: 'b', number: 1 }),
    ).resolves.toMatchObject({ kind: 'ok', value: { id: 'PR_node_1' } });
  });
});

describe('readPullRequestNodes', () => {
  it('reads one node per id and types the nodes it cannot observe', async () => {
    const { client } = clientFor(() => ({
      data: { nodes: [pullRequestNode(), null, null] },
      errors: [
        { type: 'NOT_FOUND', path: ['nodes', 1] },
        { type: 'INTERNAL', path: ['nodes', 2] },
      ],
    }));

    const read = await readPullRequestNodes(client, ['a', 'b', 'c']);

    expect(read.kind === 'ok' && read.value.map(({ kind }) => kind)).toEqual([
      'ok',
      'lost_access',
      'transient',
    ]);
  });

  it('treats a null node without an error as a transient failure', async () => {
    const { client } = clientFor(() => ({ data: { nodes: [null] } }));
    const read = await readPullRequestNodes(client, ['a']);

    expect(read.kind === 'ok' && read.value).toEqual([{ kind: 'transient' }]);
  });
});

describe('readFailedChecks', () => {
  const context = (id: string, conclusion: string) => ({
    __typename: 'CheckRun',
    id,
    name: `job ${id}`,
    conclusion,
  });

  const page = (nodes: Array<unknown>, next: string | null): ApiReply => ({
    data: {
      node: {
        commits: {
          nodes: [
            {
              commit: {
                statusCheckRollup: {
                  contexts: {
                    pageInfo: { hasNextPage: next !== null, endCursor: next },
                    nodes,
                  },
                },
              },
            },
          ],
        },
      },
    },
  });

  it('pages past the first 100 contexts, so a late failure is found', async () => {
    const { api, client } = clientFor(({ variables }) =>
      variables['after'] === null
        ? page(
            Array.from({ length: 100 }, (_, i) =>
              context(`ok-${i}`, 'SUCCESS'),
            ),
            'cursor-1',
          )
        : page(
            [
              context('late', 'CANCELLED'),
              {
                __typename: 'StatusContext',
                id: 's1',
                context: 'ci/legacy',
                state: 'ERROR',
              },
            ],
            null,
          ),
    );

    const read = await readFailedChecks(client, 'PR_node_1');

    expect(read).toEqual({
      kind: 'ok',
      value: [
        { id: 'late', name: 'job late', conclusion: 'CANCELLED' },
        { id: 's1', name: 'ci/legacy', conclusion: 'ERROR' },
      ],
    });
    expect(api.calls).toHaveLength(2);
  });
});

describe('readActivity', () => {
  const review = (id: string, at: string) => ({
    id,
    author: { login: 'octocat' },
    url: `https://github.com/usestead/stead/pull/7#${id}`,
    submittedAt: at,
  });

  it('reads backward until a page reaches the previous observation', async () => {
    const { api, client } = clientFor(({ variables }) => ({
      data: {
        node: {
          reviews:
            variables['before'] === null
              ? {
                  pageInfo: { hasPreviousPage: true, startCursor: 'c1' },
                  nodes: [review('r3', '2026-12-11T09:50:00Z')],
                }
              : {
                  pageInfo: { hasPreviousPage: true, startCursor: 'c0' },
                  nodes: [
                    review('r2', '2026-12-11T09:40:00Z'),
                    review('r1', '2026-12-11T08:00:00Z'),
                  ],
                },
        },
      },
    }));

    const read = await readActivity(
      client,
      'PR_node_1',
      'review',
      new Date('2026-12-11T09:00:00Z'),
    );

    expect(read.kind === 'ok' && read.value.map(({ id }) => id)).toEqual([
      'r3',
      'r2',
      'r1',
    ]);
    expect(api.calls).toHaveLength(2);
  });

  it('names a deleted author ghost', async () => {
    const { client } = clientFor(() => ({
      data: {
        node: {
          comments: {
            pageInfo: { hasPreviousPage: false, startCursor: null },
            nodes: [
              {
                id: 'c1',
                author: null,
                url: 'https://github.com/usestead/stead/pull/7#c1',
                createdAt: '2026-12-11T09:50:00Z',
              },
            ],
          },
        },
      },
    }));

    const read = await readActivity(
      client,
      'PR_node_1',
      'comment',
      new Date(0),
    );

    expect(read.kind === 'ok' && read.value[0]?.author).toBe('ghost');
  });
});
