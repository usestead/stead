import { z } from 'zod';

import {
  GRAPHQL,
  gitlabIo,
  httpFailure,
  REST,
} from '../../testing/gitlab-test-io';
import { createGitlabClient, gitlabBackoff } from './client';

const ANY = z.object({});

afterEach(() => {
  gitlabBackoff.reset();
});

describe('createGitlabClient', () => {
  it('sends no credential without a token, and follows no redirect', async () => {
    const io = gitlabIo({ [`${REST}/projects/1`]: ['{}'] });
    await createGitlabClient({ fetch: io.fetch, token: undefined }).get(
      '/projects/1',
    );

    expect(io.sent[0]?.init).toEqual({ followRedirects: false });
  });

  it('binds the token to the origin of the instance', async () => {
    const io = gitlabIo({ [GRAPHQL]: ['{"data":{"a":1}}'] });
    await createGitlabClient({ fetch: io.fetch, token: 'glpat-1' }).graphql(
      '{ a }',
      {},
      ANY,
    );

    expect(io.sent[0]?.init).toMatchObject({
      followRedirects: false,
      authorization: { origin: 'https://gitlab.com', value: 'Bearer glpat-1' },
    });
  });

  it('waits after a limit, for the limited API alone', async () => {
    const reset = String(Math.ceil(Date.now() / 1000) + 60);

    const io = gitlabIo({
      [GRAPHQL]: [httpFailure(429, { remaining: '0', reset })],
      [`${REST}/projects/1`]: ['{}'],
    });

    const client = createGitlabClient({ fetch: io.fetch, token: undefined });
    await client.graphql('{ a }', {}, ANY);

    expect(await client.graphql('{ a }', {}, ANY)).toMatchObject({
      kind: 'failed',
      failure: { httpStatus: 429, rateLimit: { reset } },
    });
    expect((await client.get('/projects/1')).kind).toBe('ok');
    expect(io.sent.map(({ url }) => url)).toEqual([
      GRAPHQL,
      `${REST}/projects/1`,
    ]);
  });

  it.each([
    ['text that is not JSON', '<html>'],
    ['a refused query', '{"errors":[{"message":"Query too large"}]}'],
    ['null data', '{"data":null}'],
  ])('fails %s as parse', async (_name, body) => {
    const io = gitlabIo({ [GRAPHQL]: [body] });
    const client = createGitlabClient({ fetch: io.fetch, token: undefined });

    expect(await client.graphql('{ a }', {}, ANY)).toMatchObject({
      kind: 'failed',
      failure: { type: 'parse' },
    });
  });

  it('names the fields that an error is at, below, or above', async () => {
    const io = gitlabIo({
      [GRAPHQL]: [
        '{"data":{},"errors":[{"path":["project","issue","notes",0]},{"message":"no path"}]}',
        '{"data":{},"errors":[{"path":["project","issue"]}]}',
      ],
    });

    const client = createGitlabClient({ fetch: io.fetch, token: undefined });
    const below = await client.graphql('{ a }', {}, ANY);
    const above = await client.graphql('{ a }', {}, ANY);

    if (below.kind !== 'ok' || above.kind !== 'ok') throw new Error();

    expect(below.failedAt('project', 'issue', 'notes')).toBe(true);
    expect(above.failedAt('project', 'issue', 'notes')).toBe(true);
    // An error without a path is about the whole answer.
    expect(below.failedAt('project', 'issue', 'movedTo')).toBe(true);
    expect(above.failedAt('project', 'mergeRequest')).toBe(false);
  });
});
