import { z } from 'zod';

import type {
  WebAdapterIo,
  WebFetchFailure,
  WebRequestInit,
} from '../web/web-adapters';
import { githubBackoff, type GithubBackoff } from './rate-limit/backoff';

export const GITHUB_API_ORIGIN = 'https://api.github.com';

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
  /** Starts the wait for a GraphQL `RATE_LIMITED` error that the caller read
   *  itself. */
  readonly noteGraphqlRateLimit: () => void;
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
  readonly backoff?: GithubBackoff;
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

    const result = await fetch(url, authorized(init, credential, origin));

    if ('type' in result) backoff.observe(credential.key, result);
    else backoff.succeed(credential.key);

    return result;
  };

  const noteGraphqlRateLimit = () =>
    backoff.observe(credential.key, GRAPHQL_RATE_LIMIT);

  return {
    apiOrigin,
    credential,
    noteGraphqlRateLimit,
    fetch: send,
    graphql: async (query, variables = {}) => {
      const response = await send(`${origin}/graphql`, {
        accept: 'application/vnd.github+json',
        body: {
          contentType: 'application/json',
          text: JSON.stringify({ query, variables }),
        },
      });

      if ('type' in response) return { kind: 'failed', failure: response };

      return readGraphql(response.body, noteGraphqlRateLimit);
    },
  };
}

function authorized(
  init: WebRequestInit | undefined,
  credential: GithubCredential,
  origin: string,
): WebRequestInit | undefined {
  if (credential.token === undefined) return init;

  return {
    ...init,
    authorization: { origin, value: `Bearer ${credential.token}` },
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
  noteRateLimit: () => void,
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

  if (errors.some((error) => error.type === 'RATE_LIMITED')) {
    noteRateLimit();

    return { kind: 'failed', failure: GRAPHQL_RATE_LIMIT };
  }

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
