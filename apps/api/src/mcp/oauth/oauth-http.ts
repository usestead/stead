import { isString } from '@workspace/runtime-safety';
import type { FetchLike } from '@modelcontextprotocol/client';
import type { Response as UndiciResponse } from 'undici';
import { z } from 'zod';

import type { McpFetchFunction } from '../egress/mcp-fetch';
import { McpOAuthError } from './oauth-failure';

/** No OAuth document or token answer is near this size; a larger body is a fault. */
export const OAUTH_BODY_LIMIT_BYTES = 256 * 1024;

const NULL_BODY_STATUSES = new Set([101, 204, 205, 304]);

export const chunkSchema = z.instanceof(Uint8Array);

/** Reads at most `limit` bytes, then fails without buffering the rest. */
async function readBounded(
  body: UndiciResponse['body'],
  limit: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const chunks: Array<Uint8Array> = [];
  let total = 0;
  const reader = body?.getReader();

  for (;;) {
    const read = await reader?.read();

    if (read === undefined || read.done) break;

    const chunk = chunkSchema.parse(read.value);
    total += chunk.byteLength;

    if (total > limit) {
      await reader?.cancel().catch(() => undefined);

      throw new McpOAuthError('response_too_large');
    }

    chunks.push(chunk);
  }

  const joined = new Uint8Array(total);
  let offset = 0;

  for (const chunk of chunks) {
    joined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return joined;
}

/**
 * The SDK's `FetchLike` over the admitted fetch. The two packages declare
 * incompatible `RequestInit` and `Response` types for one runtime, so the
 * request is rebuilt from the four fields the OAuth steps send and the answer
 * is copied into a global `Response` with a byte-bounded body.
 *
 * `refuse`: a 3xx answer fails, as for a token, registration, or revocation
 * request, whose body the SDK would otherwise send again. `return`: a 3xx
 * answer comes back, and the SDK's discovery follows it only within the origin
 * of the request, through this fetch, so every hop is judged again.
 */
export function oauthFetchLike(
  send: McpFetchFunction,
  redirects: 'refuse' | 'return',
): FetchLike {
  return async (url, init) => {
    const response = await send(url, {
      method: init?.method ?? 'GET',
      headers: Object.fromEntries(new Headers(init?.headers)),
      body:
        init?.body instanceof URLSearchParams
          ? init.body.toString()
          : isString(init?.body)
            ? init.body
            : undefined,
      signal: init?.signal ?? undefined,
    });

    const isRedirect = response.status >= 300 && response.status < 400;

    if (isRedirect && redirects === 'refuse') {
      await response.body?.cancel();

      throw new McpOAuthError('redirect_refused');
    }

    const bytes = NULL_BODY_STATUSES.has(response.status)
      ? null
      : await readBounded(response.body, OAUTH_BODY_LIMIT_BYTES);

    return new Response(bytes, {
      status: response.status,
      statusText: response.statusText,
      headers: Object.fromEntries(response.headers),
    });
  };
}
