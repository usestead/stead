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
  const { fetch } = api.createFetch();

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

  it('returns not_found when GitHub names the pull request missing', async () => {
    const { client } = clientFor(() => ({
      data: { repository: { pullRequest: null } },
      errors: [{ type: 'NOT_FOUND', path: ['repository', 'pullRequest'] }],
    }));

    await expect(
      readPullRequest(client, { owner: 'a', repo: 'b', number: 1 }),
    ).resolves.toEqual({ kind: 'not_found' });
  });

  it('returns partial, not not_found, when another error hides the pull request', async () => {
    const { client } = clientFor(() => ({
      data: { repository: { pullRequest: null } },
      errors: [{ type: 'INTERNAL', path: ['repository', 'pullRequest'] }],
    }));

    await expect(
      readPullRequest(client, { owner: 'a', repo: 'b', number: 1 }),
    ).resolves.toEqual({ kind: 'partial' });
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

  it('reads a nested field error as partial, not as lost access', async () => {
    const { client } = clientFor(() => ({
      data: { nodes: [pullRequestNode()] },
      errors: [
        {
          type: 'FORBIDDEN',
          path: [
            'nodes',
            0,
            'commits',
            'nodes',
            0,
            'commit',
            'statusCheckRollup',
          ],
        },
      ],
    }));

    const read = await readPullRequestNodes(client, ['a']);

    expect(read.kind === 'ok' && read.value).toEqual([{ kind: 'partial' }]);
  });
});

describe('readFailedChecks', () => {
  const HEAD = 'a'.repeat(40);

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
                oid: HEAD,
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
    const { api, client } = clientFor(({ variables }) => {
      if (variables['after'] !== null && variables['after'] !== 'cursor-1')
        throw new Error(`Unexpected cursor ${String(variables['after'])}.`);

      return variables['after'] === null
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
          );
    });

    const read = await readFailedChecks(client, 'PR_node_1', HEAD);

    expect(read).toEqual({
      kind: 'ok',
      value: [
        { id: 'late', name: 'job late', conclusion: 'CANCELLED' },
        { id: 's1', name: 'ci/legacy', conclusion: 'ERROR' },
      ],
    });
    expect(api.calls).toHaveLength(2);
  });

  it('fails a page with a GraphQL error instead of returning a shorter list', async () => {
    const { client } = clientFor(() => ({
      ...page([], null),
      errors: [{ type: 'INTERNAL', path: ['node', 'commits'] }],
    }));

    await expect(readFailedChecks(client, 'PR_node_1', HEAD)).resolves.toEqual({
      kind: 'partial',
    });
  });

  it('fails a read whose page belongs to another head', async () => {
    const { client } = clientFor(() => page([context('x', 'FAILURE')], null));

    const read = await readFailedChecks(client, 'PR_node_1', 'b'.repeat(40));

    expect(read.kind).toBe('failed');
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
            variables['before'] !== null && variables['before'] !== 'c1'
              ? null
              : variables['before'] === null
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

describe('query documents', () => {
  const emptyActivity = (field: string) => ({
    data: {
      node: {
        [field]: {
          pageInfo: { hasPreviousPage: false, startCursor: null },
          nodes: [],
        },
      },
    },
  });

  it('selects the pull request by repository and number, and nodes by id', async () => {
    const { api, client } = clientFor(({ variables }) =>
      'ids' in variables
        ? { data: { nodes: [pullRequestNode()] } }
        : { data: { repository: { pullRequest: pullRequestNode() } } },
    );

    await readPullRequest(client, { owner: 'a', repo: 'b', number: 7 });
    await readPullRequestNodes(client, ['PR_a']);

    expect(api.calls[0]?.query).toContain(
      'repository(owner: $owner, name: $repo) { pullRequest(number: $number)',
    );
    expect(api.calls[0]?.variables).toEqual({
      owner: 'a',
      repo: 'b',
      number: 7,
    });
    expect(api.calls[1]?.query).toContain('nodes(ids: $ids)');
    expect(api.calls[1]?.variables).toEqual({ ids: ['PR_a'] });
  });

  it('reads only submitted review states, and comments by creation time', async () => {
    const { api, client } = clientFor(({ query }) =>
      emptyActivity(query.includes('reviews(') ? 'reviews' : 'comments'),
    );

    await readActivity(client, 'PR_a', 'review', new Date(0));
    await readActivity(client, 'PR_a', 'comment', new Date(0));

    const [reviews, comments] = api.calls.map(({ query }) => query);

    expect(reviews).toContain(
      'reviews(last: 20, states: [APPROVED, CHANGES_REQUESTED, COMMENTED, DISMISSED], before: $before)',
    );
    expect(reviews).toContain('submittedAt');
    expect(comments).toContain('comments(last: 20, before: $before)');
    expect(comments).toContain('createdAt');
  });
});

describe('read failures and limits', () => {
  it('reports an answer of the wrong shape as a parse failure', async () => {
    const { client } = clientFor(() => ({ data: { repository: 'nope' } }));

    const read = await readPullRequest(client, {
      owner: 'a',
      repo: 'b',
      number: 1,
    });

    expect(read.kind === 'failed' && read.failure.type).toBe('parse');
    expect(read.kind === 'failed' && read.failure.message).not.toBe('');
  });

  it('treats a forbidden node as lost access', async () => {
    const { client } = clientFor(() => ({
      data: { nodes: [null] },
      errors: [{ type: 'FORBIDDEN', path: ['nodes', 0] }],
    }));

    const read = await readPullRequestNodes(client, ['a']);

    expect(read.kind === 'ok' && read.value).toEqual([{ kind: 'lost_access' }]);
  });

  it('finds no failed check on a pull request without a commit', async () => {
    const { client } = clientFor(() => ({
      data: { node: { commits: { nodes: [] } } },
    }));

    await expect(
      readFailedChecks(client, 'PR_a', 'a'.repeat(40)),
    ).resolves.toEqual({
      kind: 'ok',
      value: [],
    });
  });

  const page = (
    nodes: Array<unknown>,
    pageInfo: { hasPreviousPage: boolean; startCursor: string | null },
  ) => ({ data: { node: { reviews: { pageInfo, nodes } } } });

  const review = (id: string, at: string) => ({
    id,
    author: { login: 'hubot' },
    url: `https://github.com/usestead/stead/pull/7#${id}`,
    submittedAt: at,
  });

  it('reads past ten pages until a page reaches the last observation', async () => {
    let n = 0;

    const { api, client } = clientFor(() => {
      n += 1;

      return page(
        [
          review(
            `r${n}`,
            n < 12 ? '2026-12-11T09:50:00Z' : '2026-12-11T08:00:00Z',
          ),
        ],
        { hasPreviousPage: true, startCursor: `c${n}` },
      );
    });

    const read = await readActivity(
      client,
      'PR_a',
      'review',
      new Date('2026-12-11T09:00:00Z'),
    );

    expect(api.calls).toHaveLength(12);
    expect(read.kind === 'ok' && read.value).toHaveLength(12);
    expect(read.kind === 'ok' && read.value[0]?.author).toBe('hubot');
  });

  it('fails a page with a GraphQL error, so a hidden item is not acknowledged', async () => {
    const { client } = clientFor(() => ({
      ...page([review('r1', '2026-12-11T09:50:00Z'), null], {
        hasPreviousPage: false,
        startCursor: null,
      }),
      errors: [{ type: 'INTERNAL', path: ['node', 'reviews', 'nodes', 1] }],
    }));

    await expect(
      readActivity(client, 'PR_a', 'review', new Date('2026-12-11T09:00:00Z')),
    ).resolves.toEqual({ kind: 'partial' });
  });

  it('stops at a review submitted exactly at the last observation', async () => {
    const { api, client } = clientFor(() =>
      page([review('r1', '2026-12-11T09:00:00Z')], {
        hasPreviousPage: true,
        startCursor: 'c1',
      }),
    );

    await readActivity(
      client,
      'PR_a',
      'review',
      new Date('2026-12-11T09:00:00Z'),
    );

    expect(api.calls).toHaveLength(1);
  });

  it('stops when GitHub names no cursor for the previous page', async () => {
    const { api, client } = clientFor(() =>
      page([review('r1', '2026-12-11T09:50:00Z')], {
        hasPreviousPage: true,
        startCursor: null,
      }),
    );

    await readActivity(client, 'PR_a', 'review', new Date(0));

    expect(api.calls).toHaveLength(1);
  });
});
