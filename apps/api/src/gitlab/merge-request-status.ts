import { z } from 'zod';

import type { CompiledPolicy } from '../tools/permissions';
import { createAddressAdmission } from '../web/admission';
import type { createApiFetch } from '../web/api-fetch';
import type { WebFetchFailure } from '../web/web-adapters';
import {
  createGitlabClient,
  GITLAB_ORIGIN,
  type GitlabClient,
} from './api/client';
import {
  parseMergeRequestLink,
  type MergeRequestLink,
} from './merge-request-link';

/**
 * GitLab refuses an anonymous query above complexity 200. Five projects with
 * ten merge requests each cost about 175, and one project with 50 costs less.
 */
const PROJECTS_PER_REQUEST = 5;

/** Manual and skipped jobs do not run, so they are not part of the total. */
const STATUS_FRAGMENT = `fragment Status on MergeRequest {
  iid title webUrl state draft
  diffStatsSummary { additions deletions }
  headPipeline {
    status
    passed: jobs(retried: false, statuses: [SUCCESS]) { count }
    total: jobs(retried: false, statuses: [CREATED, WAITING_FOR_RESOURCE, PREPARING, WAITING_FOR_CALLBACK, PENDING, RUNNING, SCHEDULED, SUCCESS, FAILED, CANCELING, CANCELED]) { count }
  }
}`;

const countSchema = z.object({ count: z.number().int() });

const mergeRequestSchema = z.object({
  iid: z.string(),
  title: z.string(),
  webUrl: z.string(),
  state: z.enum(['opened', 'closed', 'merged', 'locked']),
  draft: z.boolean(),
  diffStatsSummary: z
    .object({ additions: z.number().int(), deletions: z.number().int() })
    .nullable(),
  headPipeline: z
    .object({ status: z.string(), passed: countSchema, total: countSchema })
    .nullable(),
});

/** A hidden value, or one of another shape, has no status; the rest keep theirs. */
const orNull = <T>(schema: z.ZodType<T>) => schema.nullable().catch(null);

/** The projects of one request, by field alias. */
const answerSchema = z.record(
  z.string(),
  orNull(
    z.object({
      mergeRequests: z.object({ nodes: z.array(orNull(mergeRequestSchema)) }),
    }),
  ),
);

export type MergeRequestStatus = {
  /** The URL GitLab returns, which the caller judges again before showing. */
  readonly url: string;
  readonly title: string;
  readonly number: number;
  readonly state: 'OPEN' | 'CLOSED' | 'MERGED';
  readonly isDraft: boolean;
  readonly additions: number;
  readonly deletions: number;
  /** The head pipeline, or null when it does not exist or was skipped. */
  readonly ci: {
    readonly state: 'SUCCESS' | 'FAILURE' | 'PENDING';
    readonly total: number;
    readonly passed: number;
  } | null;
};

export type MergeRequestStatusDeps = {
  readonly token: string | undefined;
  readonly userAgent: string;
  readonly permissionPolicy: CompiledPolicy;
  readonly createFetch: typeof createApiFetch;
  /** Hears each failed request and how many links it covered. */
  readonly onFailure: (failure: WebFetchFailure, links: number) => void;
};

/** GitLab locks a merge request only while it merges. */
const STATES = {
  opened: 'OPEN',
  locked: 'OPEN',
  closed: 'CLOSED',
  merged: 'MERGED',
} as const;

const CI_STATES: ReadonlyMap<string, 'SUCCESS' | 'FAILURE'> = new Map([
  ['SUCCESS', 'SUCCESS'],
  ['FAILED', 'FAILURE'],
  ['CANCELED', 'FAILURE'],
  ['CANCELING', 'FAILURE'],
]);

function toStatus(
  request: z.infer<typeof mergeRequestSchema>,
): MergeRequestStatus {
  const { headPipeline: pipeline, diffStatsSummary: lines } = request;

  return {
    url: request.webUrl,
    title: request.title,
    number: Number(request.iid),
    state: STATES[request.state],
    isDraft: request.draft,
    additions: lines?.additions ?? 0,
    deletions: lines?.deletions ?? 0,
    ci:
      pipeline === null || pipeline.status === 'SKIPPED'
        ? null
        : {
            state: CI_STATES.get(pipeline.status) ?? 'PENDING',
            total: pipeline.total.count,
            passed: pipeline.passed.count,
          },
  };
}

/** The merge request numbers of one project path. */
type ProjectGroup = {
  readonly project: string;
  readonly numbers: Array<string>;
};

function storedLink(url: string): MergeRequestLink {
  const link = parseMergeRequestLink(url);

  if (link === undefined)
    throw new Error(`Not a stored merge request link: ${url}`);

  return link;
}

function groupByProject(
  links: ReadonlyArray<MergeRequestLink>,
): ReadonlyArray<ProjectGroup> {
  const groups = new Map<string, ProjectGroup>();

  for (const { project, number } of links) {
    const key = project.toLowerCase();
    const group = groups.get(key) ?? { project, numbers: [] };
    group.numbers.push(String(number));
    groups.set(key, group);
  }

  return [...groups.values()];
}

/** The statuses one request found, by project and number. */
async function readGroups(
  groups: ReadonlyArray<ProjectGroup>,
  client: GitlabClient,
  onFailure: MergeRequestStatusDeps['onFailure'],
): Promise<ReadonlyArray<readonly [string, MergeRequestStatus]>> {
  const declarations = groups.map(
    (_group, index) => `$p${index}: ID!, $n${index}: [String!]`,
  );

  // Without `first`, GitLab prices each project as if it returned 100.
  const fields = groups.map(
    ({ numbers }, index) =>
      `p${index}: project(fullPath: $p${index}) { mergeRequests(iids: $n${index}, first: ${numbers.length}) { nodes { ...Status } } }`,
  );

  const variables: Record<string, string | ReadonlyArray<string>> = {};

  groups.forEach(({ project, numbers }, index) => {
    variables[`p${index}`] = project;
    variables[`n${index}`] = numbers;
  });

  const result = await client.graphql(
    `query(${declarations.join(', ')}) { ${fields.join(' ')} } ${STATUS_FRAGMENT}`,
    variables,
    answerSchema,
  );

  if (result.kind === 'failed') {
    onFailure(
      result.failure,
      groups.reduce((total, { numbers }) => total + numbers.length, 0),
    );

    return [];
  }

  return groups.flatMap(({ project }, index) =>
    (result.data[`p${index}`]?.mergeRequests.nodes ?? []).flatMap((node) =>
      node === null
        ? []
        : [[statusKey(project, node.iid), toStatus(node)] as const],
    ),
  );
}

const statusKey = (project: string, iid: string) =>
  `${project.toLowerCase()}!${iid}`;

/**
 * The status of each merge request URL, in order. GitLab answers anonymous
 * calls, so no token is needed. The request runs in `default` mode, so each
 * resolved address is judged by the `read` group's rejects.
 */
export async function readMergeRequestStatuses(
  urls: ReadonlyArray<string>,
  deps: MergeRequestStatusDeps,
): Promise<Array<MergeRequestStatus | undefined>> {
  const links = urls.map(storedLink);
  const groups = groupByProject(links);

  const session = deps.createFetch({
    origin: GITLAB_ORIGIN,
    userAgent: deps.userAgent,
    admitAddress: createAddressAdmission({
      permissionPolicy: deps.permissionPolicy,
    }),
  });

  try {
    const client = createGitlabClient({
      fetch: session.fetch,
      token: deps.token,
    });

    const requests: Array<ReturnType<typeof readGroups>> = [];

    for (let at = 0; at < groups.length; at += PROJECTS_PER_REQUEST) {
      requests.push(
        readGroups(
          groups.slice(at, at + PROJECTS_PER_REQUEST),
          client,
          deps.onFailure,
        ),
      );
    }

    const statuses = new Map((await Promise.all(requests)).flat());

    return links.map(({ project, number }) =>
      statuses.get(statusKey(project, String(number))),
    );
  } finally {
    session.dispose();
  }
}
