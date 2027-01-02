import { z } from 'zod';

import type {
  WebAdapterIo,
  WebFetchFailure,
  WebRequestInit,
} from '../../web/web-adapters';
import type { RateLimitBackoff } from '../../web/rate-limit-backoff';
import { githubBackoff } from '../rate-limit/backoff';

export const GITHUB_API_ORIGIN = 'https://api.github.com';

const GRAPHQL_PATH = '/graphql';

/** The credential key until Owner Credentials exist (#2273). */
export const INSTALLATION_CREDENTIAL_KEY = 'installation';

export type GithubCredential = {
  readonly key: string;
  readonly token?: string;
};

/** The JSON values a query's variables take. */
export type GithubGraphqlVariables = Readonly<
  Record<string, string | number | boolean | null | ReadonlyArray<string>>
>;

export type GithubGraphqlError = {
  readonly type?: string;
  readonly path?: ReadonlyArray<string | number>;
};

export type GithubGraphqlResult =
  | {
      readonly kind: 'ok';
      readonly data: unknown;
      readonly errors: ReadonlyArray<GithubGraphqlError>;
    }
  | { readonly kind: 'failed'; readonly failure: WebFetchFailure };

export type GithubClient = {
  readonly apiOrigin: string;
  readonly credential: GithubCredential;
  /** Settles a GraphQL answer the caller read itself: a `RATE_LIMITED` error
   *  starts or extends the wait, any other answer ends the run of limits.
   *  `fetch` leaves GraphQL answers unsettled, because HTTP 200 can carry a
   *  limit. */
  readonly settleGraphql: (rateLimited: boolean) => void;
  /** One request. It carries the token to the API origin only, and sends
   *  nothing while the credential waits out a rate limit. */
  readonly fetch: WebAdapterIo['fetch'];
  readonly graphql: (
    query: string,
    variables?: GithubGraphqlVariables,
  ) => Promise<GithubGraphqlResult>;
};

export type GithubClientOptions = {
  readonly fetch: WebAdapterIo['fetch'];
  readonly credential: GithubCredential;
  readonly backoff?: RateLimitBackoff;
  readonly apiOrigin?: string;
};

/** GraphQL answers `200` with the limit in the body, so no header is read. */
const GRAPHQL_RATE_LIMIT: WebFetchFailure = {
  type: 'http_status',
  message: 'The GitHub GraphQL API rate limit was reached.',
  httpStatus: 429,
  rateLimit: {},
};

const graphqlBodySchema = z.object({
  data: z.unknown().optional(),
  errors: z
    .array(
      z.object({
        type: z.string().optional(),
        path: z.array(z.union([z.string(), z.number()])).optional(),
      }),
    )
    .optional(),
});

/** Creates the client over a request function that admits and pins each
 *  address, such as a web fetch session's. */
export function createGithubClient({
  fetch,
  credential,
  backoff = githubBackoff,
  apiOrigin = GITHUB_API_ORIGIN,
}: GithubClientOptions): GithubClient {
  const origin = new URL(apiOrigin).origin;

  const send: WebAdapterIo['fetch'] = async (url, init) => {
    // The token and the wait belong to the API origin alone.
    if (new URL(url).origin !== origin) return fetch(url, init);

    const blockedUntil = backoff.blockedUntil(credential.key);

    if (blockedUntil !== undefined) return waitFailure(blockedUntil);

    const result = await fetch(url, apiInit(init, credential, origin));

    if ('type' in result) return observed(backoff, credential.key, result);

    if (new URL(url).pathname !== GRAPHQL_PATH) backoff.succeed(credential.key);

    return result;
  };

  const settleGraphql = (rateLimited: boolean) => {
    if (rateLimited) backoff.observe(credential.key, GRAPHQL_RATE_LIMIT);
    else backoff.succeed(credential.key);
  };

  return {
    apiOrigin,
    credential,
    settleGraphql,
    fetch: send,
    graphql: async (query, variables = {}) => {
      const response = await send(`${origin}${GRAPHQL_PATH}`, {
        accept: 'application/vnd.github+json',
        body: {
          contentType: 'application/json',
          text: JSON.stringify({ query, variables }),
        },
      });

      if ('type' in response) return { kind: 'failed', failure: response };

      return readGraphql(response.body, settleGraphql);
    },
  };
}

/** An API request keeps the body of a refusal, because GitHub can name a
 *  secondary limit only there, and carries the token when one is set. */
function apiInit(
  init: WebRequestInit | undefined,
  credential: GithubCredential,
  origin: string,
): WebRequestInit {
  if (credential.token === undefined) return { ...init, errorBody: true };

  return {
    ...init,
    errorBody: true,
    authorization: { origin, value: `Bearer ${credential.token}` },
  };
}

/**
 * Records a failed request with the backoff. A `403` that only its body names
 * as a secondary limit carries no header the adapter contract reads, so it
 * gains the wait as `retry-after` and fails as a rate limit, not a refusal.
 */
function observed(
  backoff: RateLimitBackoff,
  credentialKey: string,
  failure: WebFetchFailure,
): WebFetchFailure {
  const { rateLimit } = failure;

  if (
    backoff.observe(credentialKey, failure) !== 'rate_limit' ||
    failure.httpStatus !== 403 ||
    rateLimit?.retryAfter !== undefined ||
    rateLimit?.remaining === '0'
  ) {
    return failure;
  }

  const blockedUntil = backoff.blockedUntil(credentialKey) ?? Date.now();
  const seconds = Math.max(Math.ceil((blockedUntil - Date.now()) / 1000), 0);

  return {
    ...failure,
    rateLimit: { ...rateLimit, retryAfter: String(seconds) },
  };
}

function waitFailure(blockedUntil: number): WebFetchFailure {
  return {
    type: 'http_status',
    message: 'GitHub asked for a wait; no request was sent.',
    httpStatus: 429,
    rateLimit: { reset: String(Math.ceil(blockedUntil / 1000)) },
  };
}

function readGraphql(
  body: string,
  settle: (rateLimited: boolean) => void,
): GithubGraphqlResult {
  let parsed: z.infer<typeof graphqlBodySchema>;

  try {
    parsed = graphqlBodySchema.parse(JSON.parse(body));
  } catch {
    return {
      kind: 'failed',
      failure: {
        type: 'parse',
        message: 'The GitHub GraphQL response was not valid.',
      },
    };
  }

  const errors = parsed.errors ?? [];

  const rateLimited = errors.some((error) => error.type === 'RATE_LIMITED');

  settle(rateLimited);

  if (rateLimited) return { kind: 'failed', failure: GRAPHQL_RATE_LIMIT };

  if (parsed.data === undefined || parsed.data === null) {
    return {
      kind: 'failed',
      failure: {
        type: 'parse',
        message: 'The GitHub GraphQL response had no data.',
      },
    };
  }

  return { kind: 'ok', data: parsed.data, errors };
}

/**
 * The nodes of `data[root]` that the answer observed. A node is observed only
 * when it is non-null and no error path names it (D3); the others come back
 * `undefined` so callers treat them as unobserved, never as deleted.
 */
export function observedNodes(
  result: Extract<GithubGraphqlResult, { kind: 'ok' }>,
  root = 'nodes',
): ReadonlyArray<unknown> {
  const { data, errors } = result;
  const roots = z.record(z.string(), z.array(z.unknown())).safeParse(data);
  const list = roots.success ? roots.data[root] : undefined;

  if (list === undefined) return [];

  return list.map((node, index) => {
    const named = errors.some(
      ({ path }) =>
        path?.[0] === root && (path.length === 1 || path[1] === index),
    );

    return node === null || named ? undefined : node;
  });
}
