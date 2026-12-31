import { z } from 'zod';

import { RateLimitBackoff } from '../../web/rate-limit-backoff';
import { parseJsonBody } from '../../web/web-adapter-kit';
import type {
  WebAdapterIo,
  WebFetchFailure,
  WebRequestInit,
} from '../../web/web-adapters';
import { GITLAB_HOST } from './url';

export const GITLAB_ORIGIN = `https://${GITLAB_HOST}`;

/** GitLab counts REST and GraphQL separately, so each API waits alone. */
type GitlabApi = 'rest' | 'graphql';

/** The one backoff every GitLab request of this process shares. */
export const gitlabBackoff = new RateLimitBackoff();

export type GitlabFailed = {
  readonly kind: 'failed';
  readonly failure: WebFetchFailure;
};

export type GitlabRestResult =
  | { readonly kind: 'ok'; readonly body: string }
  | GitlabFailed;

export type GitlabGraphqlResult<T> =
  | {
      readonly kind: 'ok';
      readonly data: T;
      /** Whether an error names a field at or below this path. */
      readonly failedAt: (...path: ReadonlyArray<string>) => boolean;
    }
  | GitlabFailed;

export type GitlabGraphqlVariables = Readonly<
  Record<string, string | null | ReadonlyArray<string>>
>;

export type GitlabClient = {
  readonly token: string | undefined;
  /** One `GET` below `/api/v4`. */
  readonly get: (path: string) => Promise<GitlabRestResult>;
  /** One query, whose `data` must match the schema. */
  readonly graphql: <T>(
    query: string,
    variables: GitlabGraphqlVariables,
    schema: z.ZodType<T>,
  ) => Promise<GitlabGraphqlResult<T>>;
};

type GitlabClientOptions = {
  readonly fetch: WebAdapterIo['fetch'];
  readonly token: string | undefined;
};

const errorsSchema = z
  .array(
    z.object({ path: z.array(z.union([z.string(), z.number()])).optional() }),
  )
  .optional();

/**
 * Creates the client over a request function that admits and pins each
 * address. It follows no redirect: GitLab redirects a renamed project to
 * `/projects/<id>`, a text that hides the new path from the `read` group.
 */
export function createGitlabClient(options: GitlabClientOptions): GitlabClient {
  return {
    token: options.token,
    get: (path) => send(options, 'rest', `v4${path}`, {}),
    graphql: async (query, variables, schema) => {
      const result = await send(options, 'graphql', 'graphql', {
        accept: 'application/json',
        body: {
          contentType: 'application/json',
          text: JSON.stringify({ query, variables }),
        },
      });

      return result.kind === 'ok' ? readGraphql(result.body, schema) : result;
    },
  };
}

async function send(
  { fetch, token }: GitlabClientOptions,
  api: GitlabApi,
  path: string,
  init: WebRequestInit,
): Promise<GitlabRestResult> {
  const key = `${GITLAB_HOST}/${api}`;
  const blockedUntil = gitlabBackoff.blockedUntil(key);

  if (blockedUntil !== undefined) {
    return { kind: 'failed', failure: waitFailure(blockedUntil) };
  }

  const result = await fetch(`${GITLAB_ORIGIN}/api/${path}`, {
    ...init,
    followRedirects: false,
    ...(token !== undefined && {
      authorization: { origin: GITLAB_ORIGIN, value: `Bearer ${token}` },
    }),
  });

  if ('type' in result) {
    gitlabBackoff.observe(key, result);

    return { kind: 'failed', failure: result };
  }

  gitlabBackoff.succeed(key);

  return { kind: 'ok', body: result.body };
}

/** GitLab refuses a query it cannot run, such as one that is too complex, with
 *  200 and no data, which no schema here accepts. */
function readGraphql<T>(
  body: string,
  schema: z.ZodType<T>,
): GitlabGraphqlResult<T> {
  const answer = parseJsonBody(
    body,
    z.object({ data: schema, errors: errorsSchema }),
  );

  if (answer === undefined) return parseFailed();

  const paths = (answer.errors ?? []).map(({ path = [] }) => path);

  return {
    kind: 'ok',
    data: answer.data,
    failedAt: (...path) =>
      paths.some((failed) =>
        path.every(
          (key, index) => index >= failed.length || failed[index] === key,
        ),
      ),
  };
}

function parseFailed(): GitlabFailed {
  return {
    kind: 'failed',
    failure: { type: 'parse', message: 'The GitLab response was not valid.' },
  };
}

function waitFailure(blockedUntil: number): WebFetchFailure {
  return {
    type: 'http_status',
    message: 'GitLab asked for a wait; no request was sent.',
    httpStatus: 429,
    rateLimit: { reset: String(Math.ceil(blockedUntil / 1000)) },
  };
}
