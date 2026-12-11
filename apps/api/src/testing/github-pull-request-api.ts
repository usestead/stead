import { z } from 'zod';

import type { ApiFetch } from '../web/api-fetch';
import type {
  WebFetchFailure,
  WebRequestInit,
  WebResponse,
} from '../web/web-adapters';

const callSchema = z.object({
  query: z.string(),
  variables: z.record(
    z.string(),
    z.union([z.string(), z.number(), z.null(), z.array(z.string())]),
  ),
});

export type GraphqlCall = z.infer<typeof callSchema>;

type CountByState = { state: string; count: number };

export type NodeOptions = {
  id?: string;
  url?: string;
  state?: 'OPEN' | 'CLOSED' | 'MERGED';
  mergeable?: 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN';
  head?: string;
  updatedAt?: string;
  reviews?: number;
  comments?: number;
  /** `null` is a head without any check. */
  rollup?: {
    state: string;
    checkRuns?: Array<CountByState>;
    statuses?: Array<CountByState>;
  } | null;
  suite?: string;
};

const sumCounts = (counts: Array<CountByState> | undefined) =>
  (counts ?? []).reduce((total, { count }) => total + count, 0);

function commitOf(options: NodeOptions) {
  const rollup =
    options.rollup === undefined
      ? { state: 'SUCCESS', checkRuns: [{ state: 'SUCCESS', count: 2 }] }
      : options.rollup;

  return {
    commit: {
      checkSuites: {
        nodes: [{ updatedAt: options.suite ?? '2026-12-11T09:59:00Z' }],
      },
      statusCheckRollup:
        rollup === null
          ? null
          : {
              state: rollup.state,
              contexts: {
                checkRunCount: sumCounts(rollup.checkRuns),
                statusContextCount: sumCounts(rollup.statuses),
                checkRunCountsByState: rollup.checkRuns ?? [],
                statusContextCountsByState: rollup.statuses ?? [],
              },
            },
    },
  };
}

/** The JSON of one pull request node, as the projection selects it. */
export function pullRequestNode(options: NodeOptions = {}) {
  return {
    id: options.id ?? 'PR_node_1',
    url: options.url ?? 'https://github.com/usestead/stead/pull/7',
    state: options.state ?? 'OPEN',
    isDraft: false,
    mergeable: options.mergeable ?? 'MERGEABLE',
    updatedAt: options.updatedAt ?? '2026-12-11T10:00:00Z',
    headRefOid: options.head ?? 'a'.repeat(40),
    reviews: { totalCount: options.reviews ?? 0 },
    comments: { totalCount: options.comments ?? 0 },
    commits: { nodes: [commitOf(options)] },
  };
}

export type ApiReply =
  | {
      data: unknown;
      errors?: Array<{ type?: string; path?: Array<string | number> }>;
    }
  | WebFetchFailure;

/**
 * A scripted GitHub GraphQL endpoint behind the `createApiFetch` seam. Each
 * request reaches `respond`; the calls are recorded for assertions.
 */
export function scriptedGithubApi(respond: (call: GraphqlCall) => ApiReply) {
  const calls: Array<GraphqlCall> = [];

  const requests: Array<{
    url: string;
    authorization: WebRequestInit['authorization'];
  }> = [];

  let disposed = 0;

  const createFetch = (): ApiFetch => ({
    fetch: (url, init) => {
      const body = init?.body?.text ?? '{}';
      const call = callSchema.parse(JSON.parse(body));

      calls.push(call);
      requests.push({ url, authorization: init?.authorization });

      const reply = respond(call);

      if ('type' in reply) return Promise.resolve(reply);

      const response: WebResponse = {
        finalUrl: url,
        contentType: 'application/json',
        body: JSON.stringify(reply),
      };

      return Promise.resolve(response);
    },
    dispose: () => {
      disposed += 1;
    },
  });

  return {
    createFetch,
    calls,
    requests,
    get disposed() {
      return disposed;
    },
  };
}
