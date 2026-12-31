import { describe, expect, it, vi } from 'vitest';

import type {
  WebAdapterIo,
  WebFetchFailure,
  WebRequestInit,
  WebResponse,
} from '../../web/web-adapters';
import type { JsonValue } from '../../testing/github-test-io';
import { classifyFetchFailure } from '../../web/adapters/contract';
import { RateLimitBackoff } from '../../web/rate-limit-backoff';
import {
  createGithubClient,
  INSTALLATION_CREDENTIAL_KEY,
  observedNodes,
  type GithubGraphqlResult,
} from './client';

const TOKEN = 'ghp-canary-token';
const API = 'https://api.github.com';

type Reply = WebResponse | WebFetchFailure;

function json(value: JsonValue): WebResponse {
  return {
    finalUrl: `${API}/graphql`,
    contentType: 'application/json',
    body: JSON.stringify(value),
  };
}

function setup(replies: ReadonlyArray<Reply>, now = () => 1_000_000) {
  const remaining = [...replies];

  const calls: Array<{ url: string; init: WebRequestInit | undefined }> = [];

  const fetch = vi.fn<WebAdapterIo['fetch']>((url, init) => {
    calls.push({ url, init });

    return Promise.resolve(remaining.shift() ?? json({ data: {} }));
  });

  const backoff = new RateLimitBackoff(now);

  const client = createGithubClient({
    fetch,
    credential: { key: INSTALLATION_CREDENTIAL_KEY, token: TOKEN },
    backoff,
  });

  return { client, calls, fetch, backoff };
}

function ok(result: GithubGraphqlResult) {
  if (result.kind !== 'ok') throw new Error('expected an ok result');

  return result;
}

describe('createGithubClient', () => {
  it('sends the token to api.github.com only', async () => {
    const { client, calls } = setup([]);

    await client.fetch(`${API}/repos/a/b`, { accept: 'x' });
    await client.fetch('https://raw.githubusercontent.com/a/b/c', {
      accept: 'x',
    });
    await client.fetch('https://evil.example/path');
    await client.graphql('query { viewer { login } }');

    expect(calls.map(({ init }) => init?.authorization)).toEqual([
      { origin: API, value: `Bearer ${TOKEN}` },
      undefined,
      undefined,
      { origin: API, value: `Bearer ${TOKEN}` },
    ]);
    expect(calls[3]?.url).toBe(`${API}/graphql`);
  });

  it('sends no authorization without a token', async () => {
    const fetch = vi.fn<WebAdapterIo['fetch']>(() => Promise.resolve(json({})));

    const client = createGithubClient({
      fetch,
      credential: { key: INSTALLATION_CREDENTIAL_KEY },
    });

    await client.fetch(`${API}/repos/a/b`, { accept: 'x' });

    expect(fetch.mock.calls[0]?.[1]).toEqual({ accept: 'x', errorBody: true });
  });

  it('posts a GraphQL query with its variables', async () => {
    const { client, calls } = setup([json({ data: { viewer: {} } })]);

    ok(await client.graphql('query Q($n: Int!) { x }', { n: 1 }));

    expect(calls[0]?.init?.body).toEqual({
      contentType: 'application/json',
      text: JSON.stringify({
        query: 'query Q($n: Int!) { x }',
        variables: { n: 1 },
      }),
    });
  });

  it('sends no request during a wait, and fails as a rate limit', async () => {
    const { client, fetch } = setup([
      {
        type: 'http_status',
        message: 'The server answered HTTP 429.',
        httpStatus: 429,
        rateLimit: { retryAfter: '600' },
      },
    ]);

    await client.fetch(`${API}/repos/a/b`);
    const blocked = await client.fetch(`${API}/repos/a/c`);
    const graphql = await client.graphql('query { x }');

    expect(fetch).toHaveBeenCalledTimes(1);
    expect(blocked).toMatchObject({ httpStatus: 429 });
    expect(graphql).toMatchObject({ kind: 'failed' });
  });

  it('fails a 403 that names a secondary limit only in its body as a rate limit', async () => {
    const secondary: WebFetchFailure = {
      type: 'http_status',
      message: 'The server answered HTTP 403.',
      httpStatus: 403,
      rateLimit: { remaining: '4000' },
      body: '{"message":"You have exceeded a secondary rate limit."}',
    };

    const refusal: WebFetchFailure = {
      ...secondary,
      body: '{"message":"Resource not accessible by integration"}',
    };

    const limited = await setup([secondary], Date.now).client.fetch(
      `${API}/repos/a/b`,
    );

    const refused = await setup([refusal], Date.now).client.fetch(
      `${API}/repos/a/b`,
    );

    if (!('type' in limited) || !('type' in refused)) {
      throw new Error('expected failures');
    }

    expect(classifyFetchFailure(limited)).toBe('rate_limit');
    expect(limited.rateLimit?.retryAfter).toBe('60');
    expect(classifyFetchFailure(refused)).toBe('status');
  });

  it('starts a wait on GraphQL RATE_LIMITED', async () => {
    const { client, fetch } = setup([
      json({ data: null, errors: [{ type: 'RATE_LIMITED', message: 'x' }] }),
    ]);

    const result = await client.graphql('query { x }');

    expect(result).toMatchObject({
      kind: 'failed',
      failure: { httpStatus: 429 },
    });
    await client.graphql('query { x }');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('doubles the wait for a repeated GraphQL RATE_LIMITED', async () => {
    const clock = { now: 1_000_000 };

    const limited = json({
      data: null,
      errors: [{ type: 'RATE_LIMITED', message: 'x' }],
    });

    const { client, backoff } = setup([limited, limited], () => clock.now);

    await client.graphql('query { x }');
    clock.now += 60_000;
    await client.graphql('query { x }');

    expect(backoff.blockedUntil(INSTALLATION_CREDENTIAL_KEY)).toBe(
      clock.now + 120_000,
    );
  });

  it('fails an answer without data', async () => {
    const { client } = setup([json({ errors: [{ type: 'NOT_FOUND' }] })]);

    expect(await client.graphql('query { x }')).toMatchObject({
      kind: 'failed',
      failure: { type: 'parse' },
    });
  });
});

describe('observedNodes', () => {
  it('counts a null node as unobserved', async () => {
    const { client } = setup([
      json({ data: { nodes: [{ id: 'a' }, null, { id: 'c' }] } }),
    ]);

    const result = ok(await client.graphql('query { nodes }'));

    expect(observedNodes(result)).toEqual([
      { id: 'a' },
      undefined,
      { id: 'c' },
    ]);
  });

  it('counts a node that an errors[].path entry names as unobserved', async () => {
    const { client } = setup([
      json({
        data: { nodes: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] },
        errors: [
          { type: 'FORBIDDEN', path: ['nodes', 1, 'checkSuites'] },
          { type: 'NOT_FOUND', path: ['other', 0] },
        ],
      }),
    ]);

    const result = ok(await client.graphql('query { nodes }'));

    expect(observedNodes(result)).toEqual([
      { id: 'a' },
      undefined,
      { id: 'c' },
    ]);
  });

  it('counts every node as unobserved when an error names the list', async () => {
    const { client } = setup([
      json({
        data: { nodes: [{ id: 'a' }, { id: 'b' }] },
        errors: [{ type: 'INTERNAL', path: ['nodes'] }],
      }),
    ]);

    expect(observedNodes(ok(await client.graphql('query { nodes }')))).toEqual([
      undefined,
      undefined,
    ]);
  });
});
