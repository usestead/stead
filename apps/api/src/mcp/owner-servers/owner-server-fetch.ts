import { isString } from '@workspace/runtime-safety';

import type { McpHeaderSecret } from '../../credential-store/mcp-grants';
import { createMcpFetch, type McpFetchDeps } from '../egress/mcp-fetch';
import {
  McpGrantUnavailableError,
  toGlobalResponse,
} from '../oauth/oauth-connection-fetch';

/** The address lookup and the transport under admission: the one seam of `createMcpFetch`. */
export type OwnerServerFetchDeps = Pick<McpFetchDeps, 'resolve' | 'fetch'>;

/** A declared server with the mode `none` or `header`, as its fetch sends to it. */
export type OwnerServerTarget = {
  readonly url: string;
  readonly header?: McpHeaderSecret;
};

export type OwnerServerFetch = {
  readonly fetch: typeof globalThis.fetch;
  readonly dispose: () => void;
};

/** The headers of one request: the value only inside an attempt, and only to the declared origin. */
function headersFor(
  target: OwnerServerTarget,
  url: string,
  init: RequestInit | undefined,
  inside: boolean,
): Record<string, string> {
  const headers = new Headers(init?.headers);

  if (target.header !== undefined) {
    headers.delete(target.header.name);

    if (inside && new URL(url).origin === new URL(target.url).origin) {
      headers.set(target.header.name, target.header.value);
    }
  }

  return Object.fromEntries(headers);
}

/**
 * The fetch of one declared server with the mode `none` or `header` (D9, D10).
 * Every request passes address admission with no private-host exemption and
 * follows no redirect. The header value goes only to the declared origin and
 * only inside a Run attempt; outside one, only the close of the session
 * leaves, and it carries no value (D7).
 */
export function createOwnerServerFetch(
  deps: OwnerServerFetchDeps,
  target: OwnerServerTarget,
  inAttempt: () => boolean,
): OwnerServerFetch {
  const transport = createMcpFetch({
    mode: { kind: 'connection' },
    source: { kind: 'owner' },
    privateHosts: [],
    resolve: deps.resolve,
    fetch: deps.fetch,
  });

  const send = async (
    input: string | URL | Request,
    init: RequestInit | undefined,
  ): Promise<Response> => {
    const url = input instanceof Request ? input.url : String(input);
    const method = init?.method ?? 'GET';
    const inside = inAttempt();

    if (!inside && method.toUpperCase() !== 'DELETE') {
      throw new McpGrantUnavailableError();
    }

    return toGlobalResponse(
      await transport.fetch(url, {
        method,
        headers: headersFor(target, url, init, inside),
        body: isString(init?.body) ? init.body : undefined,
        signal: init?.signal,
      }),
    );
  };

  return { fetch: send, dispose: () => transport.dispose() };
}
