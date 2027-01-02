import { z } from 'zod';

import { gitlabBackoff } from '../gitlab/api/client';
import { createGitlabAdapter } from '../gitlab/read/adapter';
import type { WebAdapterOutcome } from '../web/adapters/contract';
import type {
  WebFetchFailure,
  WebRequestInit,
} from '../web/transport/http-client';

/** A response body, or the failure in place of one. */
type Reply = { readonly body: string } | WebFetchFailure;

type Sent = {
  readonly url: string;
  readonly init: WebRequestInit | undefined;
  readonly query: string;
  readonly variables: z.infer<typeof callSchema>['variables'];
};

const callSchema = z.object({
  query: z.string().default(''),
  variables: z.record(z.string(), z.string().nullable()).default({}),
});

/** Replies by URL, in order. Text stands for the body of a 200. */
type Routes = Readonly<Record<string, ReadonlyArray<string | WebFetchFailure>>>;

export const REST = 'https://gitlab.com/api/v4';
export const GRAPHQL = 'https://gitlab.com/api/graphql';

const isText = (reply: string | WebFetchFailure): reply is string =>
  Object(reply) !== reply;

export function httpFailure(
  httpStatus: number,
  rateLimit?: WebFetchFailure['rateLimit'],
): WebFetchFailure {
  return {
    type: 'http_status',
    message: `The server answered HTTP ${httpStatus}.`,
    httpStatus,
    ...(rateLimit !== undefined && { rateLimit }),
  };
}

/** Replies by URL, in order; an unscripted request fails the test. */
export function gitlabIo(routes: Routes) {
  gitlabBackoff.reset();
  const sent: Array<Sent> = [];

  const remaining = new Map(
    Object.entries(routes).map(([url, replies]) => [
      url,
      replies.map((reply): Reply => (isText(reply) ? { body: reply } : reply)),
    ]),
  );

  return {
    sent,
    fetch: (url: string, init?: WebRequestInit) => {
      const call = callSchema.parse(JSON.parse(init?.body?.text ?? '{}'));
      sent.push({ url, init, ...call });
      const reply = remaining.get(url)?.shift();

      if (reply === undefined) throw new Error(`unexpected request ${url}`);

      return Promise.resolve(
        'type' in reply
          ? reply
          : { finalUrl: url, contentType: 'application/json', ...reply },
      );
    },
  };
}

export async function readGitlab(url: string, routes: Routes, token?: string) {
  const io = gitlabIo(routes);

  const adapter = createGitlabAdapter({
    id: 'gitlab',
    use: 'gitlab',
    ...(token !== undefined && { token }),
  });

  const outcome = await adapter.read(new URL(url), io);

  return { outcome, sent: io.sent };
}

export function rendered(outcome: WebAdapterOutcome) {
  if (outcome.kind !== 'rendered') {
    throw new Error(`expected a render, got ${JSON.stringify(outcome)}`);
  }

  return outcome;
}
