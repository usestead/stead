import { Response as UndiciResponse } from 'undici';
import { describe, expect, it, vi } from 'vitest';

import type { McpFetchFunction } from '../egress/mcp-fetch';
import { McpOAuthError } from './oauth-failure';
import { OAUTH_BODY_LIMIT_BYTES, oauthFetchLike } from './oauth-http';

const URL_ = 'https://auth.example/token';

function sending(response: () => UndiciResponse) {
  return vi.fn<McpFetchFunction>(() => Promise.resolve(response()));
}

function streamOf(...chunks: Array<Uint8Array>) {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);

      controller.close();
    },
  });
}

async function reasonOf(run: Promise<unknown>) {
  try {
    await run;
  } catch (error) {
    return error instanceof McpOAuthError ? error.reason : 'not an oauth error';
  }

  return 'resolved';
}

describe('oauthFetchLike request', () => {
  it('forwards the method, the headers, a string body, and the signal', async () => {
    const send = sending(() => new UndiciResponse('{}'));
    const signal = new AbortController().signal;

    await oauthFetchLike(send, 'refuse')(URL_, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"a":1}',
      signal,
    });

    expect(send).toHaveBeenCalledWith(URL_, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"a":1}',
      signal,
    });
  });

  it('asks with GET, no body, and no signal when the SDK names none', async () => {
    const send = sending(() => new UndiciResponse('{}'));

    await oauthFetchLike(send, 'refuse')(URL_);

    expect(send).toHaveBeenCalledWith(URL_, {
      method: 'GET',
      headers: {},
      body: undefined,
      signal: undefined,
    });
  });
});

describe('oauthFetchLike redirects', () => {
  it.each([300, 302, 399])('refuse: a %i answer fails', async (status) => {
    const send = sending(
      () => new UndiciResponse(null, { status, headers: { location: '/x' } }),
    );

    expect(await reasonOf(oauthFetchLike(send, 'refuse')(URL_))).toBe(
      'redirect_refused',
    );
  });

  it.each([200, 299, 400])('refuse: a %i answer passes', async (status) => {
    const send = sending(() => new UndiciResponse('ok', { status }));

    const answer = await oauthFetchLike(send, 'refuse')(URL_);

    expect(answer.status).toBe(status);
    expect(await answer.text()).toBe('ok');
  });

  it('return: a redirect comes back to the caller', async () => {
    const send = sending(
      () =>
        new UndiciResponse(null, { status: 302, headers: { location: '/x' } }),
    );

    const answer = await oauthFetchLike(send, 'return')(URL_);

    expect(answer.status).toBe(302);
    expect(answer.headers.get('location')).toBe('/x');
  });
});

describe('oauthFetchLike body bound', () => {
  it('joins the chunks of a body in order', async () => {
    const send = sending(
      () =>
        new UndiciResponse(
          streamOf(
            new TextEncoder().encode('abc'),
            new TextEncoder().encode('def'),
            new TextEncoder().encode('g'),
          ),
        ),
    );

    const answer = await oauthFetchLike(send, 'refuse')(URL_);

    expect(await answer.text()).toBe('abcdefg');
  });

  it('accepts a body of exactly the limit and refuses one byte more', async () => {
    const at = sending(
      () =>
        new UndiciResponse(streamOf(new Uint8Array(OAUTH_BODY_LIMIT_BYTES))),
    );

    const answer = await oauthFetchLike(at, 'refuse')(URL_);

    expect((await answer.arrayBuffer()).byteLength).toBe(
      OAUTH_BODY_LIMIT_BYTES,
    );

    const over = sending(
      () =>
        new UndiciResponse(
          streamOf(new Uint8Array(OAUTH_BODY_LIMIT_BYTES + 1)),
        ),
    );

    expect(await reasonOf(oauthFetchLike(over, 'refuse')(URL_))).toBe(
      'response_too_large',
    );
  });
});

describe('oauthFetchLike form bodies and null-body answers', () => {
  it('sends a URLSearchParams body as text, which is how the SDK builds a token request', async () => {
    const send = sending(() => new UndiciResponse('{}'));

    await oauthFetchLike(send, 'refuse')(URL_, {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: 'c1',
      }),
    });

    expect(send.mock.calls[0]?.[1]?.body).toBe(
      'grant_type=authorization_code&code=c1',
    );
  });

  it('copies the status and headers, and gives a null-body status no body', async () => {
    const send = sending(
      () => new UndiciResponse(null, { status: 204, headers: { 'x-a': 'b' } }),
    );

    const answer = await oauthFetchLike(send, 'return')(URL_);

    expect(answer.status).toBe(204);
    expect(answer.headers.get('x-a')).toBe('b');
    expect(await answer.text()).toBe('');
  });
});
