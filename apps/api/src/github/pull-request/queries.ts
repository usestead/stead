import { z } from 'zod';

import {
  observedNodes,
  type GithubClient,
  type GithubGraphqlError,
  type GithubGraphqlResult,
} from '../api/client';
import type { WebFetchFailure } from '../../web/web-adapters';
import {
  contextSchema,
  failedChecksOf,
  projectionSchema,
  type ActivityItem,
  type FailedCheck,
  type PullRequestProjection,
} from './snapshot';

const REVIEW_STATES = '[APPROVED, CHANGES_REQUESTED, COMMENTED, DISMISSED]';
const CONTEXTS_PAGE = 100;
const ACTIVITY_PAGE = 20;
const ACTIVITY_PAGES = 10;

const PROJECTION = `
  id url state isDraft mergeable updatedAt headRefOid
  reviews(states: ${REVIEW_STATES}) { totalCount }
  comments { totalCount }
  commits(last: 1) { nodes { commit {
    checkSuites(last: 20) { nodes { updatedAt } }
    statusCheckRollup { state contexts(first: 1) {
      checkRunCount statusContextCount
      checkRunCountsByState { state count }
      statusContextCountsByState { state count }
    } }
  } } }`;

const ARM_QUERY = `query($owner: String!, $repo: String!, $number: Int!) {
  repository(owner: $owner, name: $repo) { pullRequest(number: $number) { ${PROJECTION} } }
}`;

const POLL_QUERY = `query($ids: [ID!]!) { nodes(ids: $ids) { ... on PullRequest { ${PROJECTION} } } }`;

const CONTEXTS_QUERY = `query($id: ID!, $after: String) {
  node(id: $id) { ... on PullRequest { commits(last: 1) { nodes { commit { statusCheckRollup {
    contexts(first: ${CONTEXTS_PAGE}, after: $after) {
      pageInfo { hasNextPage endCursor }
      nodes {
        __typename
        ... on CheckRun { id name conclusion }
        ... on StatusContext { id context state }
      }
    }
  } } } } } }
}`;

const activityQuery = (field: 'reviews' | 'comments', timeField: string) =>
  `query($id: ID!, $before: String) {
  node(id: $id) { ... on PullRequest {
    ${field}(last: ${ACTIVITY_PAGE}${field === 'reviews' ? `, states: ${REVIEW_STATES}` : ''}, before: $before) {
      pageInfo { hasPreviousPage startCursor }
      nodes { id author { login } url ${timeField} }
    }
  } }
}`;

const ACTIVITY_QUERIES = {
  review: { field: 'reviews', time: 'submittedAt' },
  comment: { field: 'comments', time: 'createdAt' },
} as const;

export type GithubRead<T> =
  | { readonly kind: 'ok'; readonly value: T }
  | { readonly kind: 'failed'; readonly failure: WebFetchFailure }
  | { readonly kind: 'not_found' };

export type NodeRead =
  | { readonly kind: 'ok'; readonly projection: PullRequestProjection }
  | { readonly kind: 'lost_access' }
  | { readonly kind: 'transient' };

const unknownFailure: WebFetchFailure = {
  type: 'parse',
  message: 'The GitHub GraphQL response was not the expected shape.',
};

/** The pull request that a URL names, or `not_found` when GitHub has none. */
export async function readPullRequest(
  client: GithubClient,
  target: { owner: string; repo: string; number: number },
): Promise<GithubRead<PullRequestProjection>> {
  const result = await client.graphql(ARM_QUERY, target);

  if (result.kind === 'failed') return result;

  const parsed = z
    .object({
      repository: z
        .object({ pullRequest: projectionSchema.nullable() })
        .nullable(),
    })
    .safeParse(result.data);

  if (!parsed.success) return { kind: 'failed', failure: unknownFailure };

  const projection = parsed.data.repository?.pullRequest;

  if (projection === undefined || projection === null) {
    return { kind: 'not_found' };
  }

  return { kind: 'ok', value: projection };
}

/**
 * One projection per node id, in the order of `ids`. A node that the answer
 * does not name is read; a node an error names is lost access when its type
 * says so, and a transient failure otherwise.
 */
export async function readPullRequestNodes(
  client: GithubClient,
  ids: ReadonlyArray<string>,
): Promise<GithubRead<ReadonlyArray<NodeRead>>> {
  const result = await client.graphql(POLL_QUERY, { ids });

  if (result.kind === 'failed') return result;

  const nodes = observedNodes(result);

  return {
    kind: 'ok',
    value: ids.map((_id, index) => {
      const node = projectionSchema.safeParse(nodes[index]);

      if (node.success) return { kind: 'ok', projection: node.data };

      return errorOf(result.errors, index);
    }),
  };
}

function errorOf(
  errors: ReadonlyArray<GithubGraphqlError>,
  index: number,
): NodeRead {
  const lost = errors.some(
    ({ path, type }) =>
      path?.[0] === 'nodes' &&
      path[1] === index &&
      (type === 'NOT_FOUND' || type === 'FORBIDDEN'),
  );

  return lost ? { kind: 'lost_access' } : { kind: 'transient' };
}

/** Every failed check of the current head, paging until the last context. */
export async function readFailedChecks(
  client: GithubClient,
  id: string,
): Promise<GithubRead<Array<FailedCheck>>> {
  const failed: Array<FailedCheck> = [];
  let after: string | null = null;

  for (;;) {
    const result: GithubGraphqlResult = await client.graphql(CONTEXTS_QUERY, {
      id,
      after,
    });

    if (result.kind === 'failed') return result;

    const page = parseContexts(result.data);

    if (page === undefined) return { kind: 'failed', failure: unknownFailure };

    failed.push(...failedChecksOf(page.contexts));

    if (page.next === null) return { kind: 'ok', value: failed };

    after = page.next;
  }
}

function parseContexts(data: unknown) {
  const parsed = z
    .object({
      node: z
        .object({
          commits: z.object({
            nodes: z.array(
              z.object({
                commit: z.object({
                  statusCheckRollup: z
                    .object({
                      contexts: z.object({
                        pageInfo: z.object({
                          hasNextPage: z.boolean(),
                          endCursor: z.string().nullable(),
                        }),
                        nodes: z.array(contextSchema.nullable()),
                      }),
                    })
                    .nullable(),
                }),
              }),
            ),
          }),
        })
        .nullable(),
    })
    .safeParse(data);

  if (!parsed.success) return undefined;

  const contexts =
    parsed.data.node?.commits.nodes[0]?.commit.statusCheckRollup?.contexts;

  if (contexts === undefined) return { contexts: [], next: null };

  return {
    contexts: contexts.nodes.flatMap((context) => context ?? []),
    next: contexts.pageInfo.hasNextPage ? contexts.pageInfo.endCursor : null,
  };
}

const activityNodeSchema = z.object({
  id: z.string(),
  author: z.object({ login: z.string() }).nullable(),
  url: z.string(),
  submittedAt: z.string().nullish(),
  createdAt: z.string().nullish(),
});

type ActivityNode = z.infer<typeof activityNodeSchema>;

const activityPageSchema = z.object({
  node: z
    .record(
      z.string(),
      z.object({
        pageInfo: z.object({
          hasPreviousPage: z.boolean(),
          startCursor: z.string().nullable(),
        }),
        nodes: z.array(activityNodeSchema.nullable()),
      }),
    )
    .nullable(),
});

function itemOf(
  node: ActivityNode,
  kind: ActivityItem['kind'],
): Array<ActivityItem> {
  const at = node.submittedAt ?? node.createdAt;

  if (at === null || at === undefined) return [];

  return [
    {
      id: node.id,
      kind,
      author: node.author?.login ?? 'ghost',
      url: node.url,
      at,
    },
  ];
}

/**
 * The reviews and conversation comments of one kind that are newer than
 * `since`, read backward a page at a time. A page that reaches `since` ends the
 * read, because every older page is older still.
 */
export async function readActivity(
  client: GithubClient,
  id: string,
  kind: ActivityItem['kind'],
  since: Date,
): Promise<GithubRead<Array<ActivityItem>>> {
  const { field, time } = ACTIVITY_QUERIES[kind];
  const query = activityQuery(field, time);
  const items: Array<ActivityItem> = [];
  let before: string | null = null;

  for (let page = 0; page < ACTIVITY_PAGES; page += 1) {
    const result: GithubGraphqlResult = await client.graphql(query, {
      id,
      before,
    });

    if (result.kind === 'failed') return result;

    const parsed = activityPageSchema.safeParse(result.data);
    const connection = parsed.success ? parsed.data.node?.[field] : undefined;

    if (connection === undefined) {
      return { kind: 'failed', failure: unknownFailure };
    }

    const read = connection.nodes.flatMap((node) =>
      node === null ? [] : itemOf(node, kind),
    );

    items.push(...read);

    const reachedSince = read.some(({ at }) => new Date(at) <= since);

    if (
      reachedSince ||
      !connection.pageInfo.hasPreviousPage ||
      connection.pageInfo.startCursor === null
    ) {
      return { kind: 'ok', value: items };
    }

    before = connection.pageInfo.startCursor;
  }

  return { kind: 'ok', value: items };
}
