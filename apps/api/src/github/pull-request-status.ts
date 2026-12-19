import { z } from 'zod';

import type { CompiledPolicy } from '../tools/permissions';
import { createAddressAdmission } from '../web/admission';
import type { createApiFetch } from '../web/api-fetch';
import type { WebFetchFailure } from '../web/transport/http-client';
import {
  GITHUB_API_ORIGIN,
  INSTALLATION_CREDENTIAL_KEY,
  createGithubClient,
  type GithubGraphqlResult,
  type GithubGraphqlVariables,
} from './api/client';
import { parseGithubUrl } from './api/url';

/** The check run states that count as passed, beside a `SUCCESS` status. */
const PASSED_CHECK_STATES = new Set(['SUCCESS', 'NEUTRAL', 'SKIPPED']);

const countsSchema = z
  .array(z.object({ state: z.string(), count: z.number().int() }))
  .nullable();

/** The status projection (chat-links design D5): no reviews or comments. */
const STATUS_PROJECTION = `url title number state isDraft additions deletions
  commits(last: 1) { nodes { commit { statusCheckRollup { state contexts(first: 1) {
    checkRunCount statusContextCount
    checkRunCountsByState { state count }
    statusContextCountsByState { state count }
  } } } } }`;

const aliasSchema = z
  .object({
    pullRequest: z
      .object({
        url: z.string(),
        title: z.string(),
        number: z.number().int(),
        state: z.enum(['OPEN', 'CLOSED', 'MERGED']),
        isDraft: z.boolean(),
        additions: z.number().int(),
        deletions: z.number().int(),
        commits: z.object({
          nodes: z.array(
            z.object({
              commit: z.object({
                statusCheckRollup: z
                  .object({
                    state: z.string(),
                    contexts: z.object({
                      checkRunCount: z.number().int(),
                      statusContextCount: z.number().int(),
                      checkRunCountsByState: countsSchema,
                      statusContextCountsByState: countsSchema,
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
  .nullable();

export type PullRequestStatus = {
  /** The URL GitHub returns, which the caller judges again before showing. */
  readonly url: string;
  readonly title: string;
  readonly number: number;
  readonly state: 'OPEN' | 'CLOSED' | 'MERGED';
  readonly isDraft: boolean;
  readonly additions: number;
  readonly deletions: number;
  /** The head commit's CI rollup, or null while the head has no check. */
  readonly ci: {
    readonly state: string;
    readonly total: number;
    readonly passed: number;
  } | null;
};

export type PullRequestStatusDeps = {
  readonly token: string;
  readonly userAgent: string;
  readonly permissionPolicy: CompiledPolicy;
  readonly createFetch: typeof createApiFetch;
  /** Hears a request that returned nothing, so the caller can say why. */
  readonly onFailure: (failure: WebFetchFailure) => void;
};

const sum = (
  counts: z.infer<typeof countsSchema>,
  passed: (state: string) => boolean,
) =>
  (counts ?? [])
    .filter(({ state }) => passed(state))
    .reduce((total, { count }) => total + count, 0);

function toStatus(
  pullRequest: NonNullable<
    NonNullable<z.infer<typeof aliasSchema>>['pullRequest']
  >,
): PullRequestStatus {
  const rollup = pullRequest.commits.nodes[0]?.commit.statusCheckRollup ?? null;
  const contexts = rollup?.contexts;

  return {
    url: pullRequest.url,
    title: pullRequest.title,
    number: pullRequest.number,
    state: pullRequest.state,
    isDraft: pullRequest.isDraft,
    additions: pullRequest.additions,
    deletions: pullRequest.deletions,
    ci:
      rollup === null || contexts === undefined
        ? null
        : {
            state: rollup.state,
            total: contexts.checkRunCount + contexts.statusContextCount,
            passed:
              sum(contexts.checkRunCountsByState, (state) =>
                PASSED_CHECK_STATES.has(state),
              ) +
              sum(
                contexts.statusContextCountsByState,
                (state) => state === 'SUCCESS',
              ),
          },
  };
}

/**
 * One aliased `repository` field per URL. Owner, repository, and number
 * travel as variables, never in the query text.
 */
function statusQuery(urls: ReadonlyArray<string>) {
  const variables: Record<string, string | number> = {};
  const declarations: Array<string> = [];
  const fields: Array<string> = [];

  urls.forEach((url, index) => {
    const source = URL.parse(url);
    const target = source === null ? undefined : parseGithubUrl(source);

    if (target?.kind !== 'pull')
      throw new Error(`Not a stored pull request link: ${url}`);

    Object.assign(variables, {
      [`o${index}`]: target.owner,
      [`r${index}`]: target.repo,
      [`n${index}`]: target.number,
    });
    declarations.push(
      `$o${index}: String!, $r${index}: String!, $n${index}: Int!`,
    );
    fields.push(
      `p${index}: repository(owner: $o${index}, name: $r${index}) { pullRequest(number: $n${index}) { ${STATUS_PROJECTION} } }`,
    );
  });

  return {
    query: `query(${declarations.join(', ')}) { ${fields.join(' ')} }`,
    variables: variables satisfies GithubGraphqlVariables,
  };
}

/** One alias's status: none when it is null or an error path names it. */
function aliasStatus(
  result: Extract<GithubGraphqlResult, { kind: 'ok' }>,
  alias: string,
): PullRequestStatus | undefined {
  if (result.errors.some(({ path }) => path?.[0] === alias)) return undefined;

  const data = z.record(z.string(), z.unknown()).safeParse(result.data);

  const parsed = aliasSchema.safeParse(
    data.success ? data.data[alias] : undefined,
  );

  const pullRequest = parsed.success ? parsed.data?.pullRequest : undefined;

  return pullRequest === null || pullRequest === undefined
    ? undefined
    : toStatus(pullRequest);
}

/**
 * The status of each pull request URL, in order, in one GraphQL request. The
 * client sends nothing while the installation credential waits out a known
 * rate limit. The request runs in `default` mode, so each resolved address is
 * judged by the `read` group's rejects.
 */
export async function readPullRequestStatuses(
  urls: ReadonlyArray<string>,
  deps: PullRequestStatusDeps,
): Promise<Array<PullRequestStatus | undefined>> {
  const { query, variables } = statusQuery(urls);

  const session = deps.createFetch({
    origin: GITHUB_API_ORIGIN,
    userAgent: deps.userAgent,
    admitAddress: createAddressAdmission({
      permissionPolicy: deps.permissionPolicy,
    }),
  });

  try {
    const result = await createGithubClient({
      fetch: session.fetch,
      credential: { key: INSTALLATION_CREDENTIAL_KEY, token: deps.token },
    }).graphql(query, variables);

    if (result.kind === 'failed') {
      deps.onFailure(result.failure);

      return urls.map(() => undefined);
    }

    return urls.map((_url, index) => aliasStatus(result, `p${index}`));
  } finally {
    session.dispose();
  }
}
