import { describe, expect, it, vi } from 'vitest';
import {
  API_ORIGIN,
  config as githubConfig,
  response,
  scriptedIo,
} from '../../../testing/github-test-io';
import { createGithubAdapter } from '../../../web/adapters/github/adapter';
import {
  parseGithubScope,
  searchSourcegraph,
} from './sourcegraph-search-adapter';

const COMMIT = '0123456789abcdef0123'.repeat(2);

const recordedStream = [
  'event: filters\ndata: [{"value":"repo:github.com/acme/widget","label":"Repository","count":1}]\n\n',
  'event: progress\ndata: {"done":false,"matchCount":1}\n\n',
  `event: matches\ndata: [{"type":"content","repository":"github.com/acme/widget","path":"src/answer.ts","commit":"${COMMIT}","lineMatches":[{"lineNumber":4,"line":"export const answer = 42;","offsetAndLengths":[[13,6]]},{"lineNumber":5,"line":"export const done = true;","offsetAndLengths":[[13,4]]}]}]\n\n`,
  'event: alert\ndata: {"title":"Partial results","description":"Some repositories were skipped"}\n\n',
  'event: progress\ndata: {"done":true,"matchCount":1}\n\n',
  'event: done\ndata: {}\n\n',
].join('');

const streamResponse = (body: string, status = 200) =>
  new Response(body, {
    status,
    headers: { 'content-type': 'text/event-stream' },
  });

describe('Sourcegraph streaming adapter', () => {
  it('accepts only canonical public GitHub repository scopes', () => {
    expect(parseGithubScope('https://github.com/acme/widget')).toEqual({
      owner: 'acme',
      repo: 'widget',
    });
    expect(
      parseGithubScope('https://github.com/acme/widget/tree/main'),
    ).toBeUndefined();
    expect(
      parseGithubScope('https://github.com.evil/acme/widget'),
    ).toBeUndefined();
    expect(
      parseGithubScope('https://github.com/acme/widget?tab=code'),
    ).toBeUndefined();
  });

  it('parses content, progress, alerts and emits a commit-pinned GitHub read locator', async () => {
    const fetch = vi.fn(() => Promise.resolve(streamResponse(recordedStream)));

    const result = await searchSourcegraph(
      'https://github.com/acme/widget',
      'answer',
      { fetch },
    );

    expect(result).toEqual({
      outcome: 'answered',
      alerts: ['Partial results'],
      passages: [
        {
          locator: `https://github.com/acme/widget/blob/${COMMIT}/src/answer.ts#L4-L5`,
          content: '4: export const answer = 42;\n5: export const done = true;',
          matches: [4, 5],
        },
      ],
    });
  });

  it('reports an empty result and HTTP rate limiting distinctly', async () => {
    const empty = await searchSourcegraph(
      'https://github.com/acme/widget',
      'nothing',
      {
        fetch: () =>
          Promise.resolve(
            streamResponse(
              'event: progress\ndata: {"done":true,"matchCount":0}\n\nevent: done\ndata: {}\n\n',
            ),
          ),
      },
    );

    expect(empty).toMatchObject({ outcome: 'empty', passages: [] });

    const limited = await searchSourcegraph(
      'https://github.com/acme/widget',
      'answer',
      {
        fetch: () => Promise.resolve(streamResponse('', 429)),
      },
    );

    expect(limited).toMatchObject({
      outcome: 'rate_limit',
      reason: 'http_429',
    });

    const partial = await searchSourcegraph(
      'https://github.com/acme/widget',
      'nothing',
      {
        fetch: () =>
          Promise.resolve(
            streamResponse(
              'event: progress\ndata: {"done":true,"matchCount":0,"skipped":[{"severity":"warn","title":"Backend unavailable"}]}\n\nevent: done\ndata: {}\n\n',
            ),
          ),
      },
    );

    expect(partial).toMatchObject({
      outcome: 'unavailable',
      reason: 'backend_unavailable',
      alerts: ['Backend unavailable'],
    });
  });

  it('round-trips an emitted locator through the GitHub web adapter', async () => {
    const matchedLine = 'export const answer = 42;';
    const sha = COMMIT;

    const sourcegraph = await searchSourcegraph(
      'https://github.com/acme/widget',
      'answer',
      {
        fetch: () =>
          Promise.resolve(
            streamResponse(
              [
                'event: matches',
                `data: ${JSON.stringify([
                  {
                    type: 'content',
                    repository: 'github.com/acme/widget',
                    path: 'src/answer.ts',
                    commit: sha,
                    lineMatches: [{ lineNumber: 1, line: matchedLine }],
                  },
                ])}`,
                '',
                '',
                'event: progress',
                'data: {"done":true,"matchCount":1}',
                '',
                '',
                'event: done',
                'data: {}',
                '',
                '',
              ].join('\n'),
            ),
          ),
      },
    );

    const passage = sourcegraph.passages[0];

    if (!passage) throw new Error('expected a Sourcegraph passage');
    const blob = Buffer.from(matchedLine).toString('base64');
    const url = `${API_ORIGIN}/repos/acme/widget/contents/src/answer.ts?ref=${sha}`;

    const scripted = scriptedIo(
      new Map([
        [
          url,
          [
            response({
              content: blob,
              encoding: 'base64',
              size: matchedLine.length,
            }),
          ],
        ],
      ]),
    );

    const outcome = await createGithubAdapter(githubConfig(), {
      apiOrigin: API_ORIGIN,
    }).read(new URL(passage.locator), scripted.io);

    expect(outcome).toMatchObject({ kind: 'rendered', content: matchedLine });
    expect(scripted.requests.map(({ url: requested }) => requested)).toEqual([
      url,
    ]);
  });

  it('bounds response bytes and events', async () => {
    const tooManyBytes = await searchSourcegraph(
      'https://github.com/acme/widget',
      'answer',
      {
        fetch: () => Promise.resolve(streamResponse(recordedStream)),
        limits: { maxBytes: 16 },
      },
    );

    expect(tooManyBytes).toMatchObject({
      outcome: 'unavailable',
      reason: 'stream_bound_reached',
    });

    const tooManyEvents = await searchSourcegraph(
      'https://github.com/acme/widget',
      'answer',
      {
        fetch: () => Promise.resolve(streamResponse(recordedStream)),
        limits: { maxEvents: 1 },
      },
    );

    expect(tooManyEvents).toMatchObject({
      outcome: 'unavailable',
      reason: 'stream_bound_reached',
    });
  });
});
