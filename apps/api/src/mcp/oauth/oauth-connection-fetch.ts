import { extractWWWAuthenticateParams } from '@modelcontextprotocol/client';
import { isRecord, isString } from '@workspace/runtime-safety';
import type { Response as UndiciResponse } from 'undici';

import {
  CredentialRefreshUnavailableError,
  CredentialUnusableError,
} from '../../credential-store/credential-refresh-options';
import type { McpFetchFunction } from '../egress/mcp-fetch';
import type {
  McpAccessGrant,
  McpGrantSnapshot,
  McpGrantStore,
} from '../../credential-store/mcp-grant-store';
import { chunkSchema } from './oauth-http';

/** The fixed text of a request that could not carry a token: no URL, no token, no cause. */
export class McpGrantUnavailableError extends Error {
  constructor() {
    super('The MCP OAuth grant is not available for this request.');
    this.name = 'McpGrantUnavailableError';
  }
}

export type OAuthConnectionFetchDeps = {
  /** The admitted, redirect-free fetch of a `connection`. */
  readonly send: McpFetchFunction;
  readonly access: Pick<
    McpGrantStore,
    | 'current'
    | 'recover'
    | 'markNeedsLogin'
    | 'recordChallengeScope'
    | 'fingerprintAsSeen'
  >;
  readonly key: { readonly resource: string; readonly issuer: string };
  /**
   * The server lost access: a new login is the only way back. `fingerprint`
   * holds the grant this request used, or is absent when the store could
   * not be read.
   */
  readonly onLostAccess: (fingerprint: string | undefined) => void;
};

type Outgoing = {
  readonly method: string;
  readonly headers: Headers;
  readonly body: string | undefined;
  readonly signal: AbortSignal | undefined;
};

/**
 * Whether a rejected request may be sent again. A tool call never is, and a
 * JSON-RPC batch never is: it may hold a tool call among its messages.
 */
function isResendable(body: string | undefined): boolean {
  if (body === undefined) return true;

  try {
    const parsed: unknown = JSON.parse(body);

    if (Array.isArray(parsed)) return false;

    return !(isRecord(parsed) && parsed['method'] === 'tools/call');
  } catch {
    return true;
  }
}

function outgoing(init: RequestInit | undefined): Outgoing {
  return {
    method: init?.method ?? 'GET',
    headers: new Headers(init?.headers),
    body: isString(init?.body) ? init.body : undefined,
    signal: init?.signal ?? undefined,
  };
}

/**
 * Some servers answer 401, not 404, for an expired session, so a 401 to such a
 * request does not prove a dead token. The next `initialize` names no session
 * and tells.
 */
function namesSession(request: Outgoing): boolean {
  return request.headers.has('mcp-session-id');
}

/** A global `Response` over the answer, streamed: nothing is buffered and a cancel reaches the socket. */
export function toGlobalResponse(response: UndiciResponse): Response {
  const reader = response.body?.getReader();

  const body =
    reader === undefined
      ? null
      : new ReadableStream<Uint8Array>({
          async pull(controller) {
            const read = await reader.read();

            if (read.done) controller.close();
            else controller.enqueue(chunkSchema.parse(read.value));
          },
          cancel: (reason) => reader.cancel(reason),
        });

  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers: Object.fromEntries(response.headers),
  });
}

class OAuthConnection {
  private readonly resourceOrigin: string;

  constructor(private readonly deps: OAuthConnectionFetchDeps) {
    this.resourceOrigin = new URL(deps.key.resource).origin;
  }

  async request(
    input: string | URL | Request,
    init: RequestInit | undefined,
  ): Promise<Response> {
    const target = input instanceof Request ? input.url : String(input);
    const request = outgoing(init);

    if (new URL(target).origin !== this.resourceOrigin) {
      return toGlobalResponse(await this.sendWith(target, request, undefined));
    }

    const grant = await this.deps.access
      .current(this.deps.key)
      .catch((error: unknown) => this.lose(error));

    const response = await this.sendWith(target, request, grant.accessToken);

    if (response.status === 403) await this.challenge(response, grant);

    if (response.status !== 401 || !isResendable(request.body)) {
      return toGlobalResponse(response);
    }

    // A recovery with no refresh token ends the login, and this 401 may only
    // mean an expired session.
    if (namesSession(request) && !grant.refreshable) {
      return toGlobalResponse(response);
    }

    await response.body?.cancel();

    return toGlobalResponse(await this.retry(target, request, grant));
  }

  /**
   * The one recovery of a rejected request: a second rejection is lost access.
   * Not for a request that names a session: see `namesSession`.
   */
  private async retry(
    target: string,
    request: Outgoing,
    rejected: McpAccessGrant,
  ): Promise<UndiciResponse> {
    const recovered = await this.deps.access
      .recover(this.deps.key, rejected.accessToken)
      .catch((error: unknown) => this.lose(error));

    const second = await this.sendWith(target, request, recovered.accessToken);

    if (second.status === 403) await this.challenge(second, recovered);

    if (second.status === 401 && !namesSession(request)) {
      // Lost access is recorded first: a store error must not hide it.
      await this.loseAccess(recovered);

      await this.deps.access.markNeedsLogin(recovered).catch(() => {
        // The server is `auth` either way; the 401 answer still reaches the caller.
      });
    }

    return second;
  }

  private sendWith(
    target: string,
    request: Outgoing,
    token: string | undefined,
  ): Promise<UndiciResponse> {
    const headers = new Headers(request.headers);

    if (token !== undefined) headers.set('authorization', `Bearer ${token}`);

    return this.deps.send(target, {
      method: request.method,
      headers: Object.fromEntries(headers),
      body: request.body,
      signal: request.signal,
    });
  }

  /**
   * Reports lost access with the grant this request used: a login after it
   * read that grant then counts as a change. A failed read of the store
   * still reports the loss, without that fingerprint.
   */
  private async loseAccess(seen: McpGrantSnapshot | undefined): Promise<void> {
    const fingerprint = await this.deps.access
      .fingerprintAsSeen(this.deps.key, seen)
      .catch(() => undefined);

    this.deps.onLostAccess(fingerprint);
  }

  private async lose(error: unknown): Promise<never> {
    // A refresh that could not run is not lost access: the next attempt may.
    if (error instanceof CredentialUnusableError) {
      await this.loseAccess(error.grant);

      throw new McpGrantUnavailableError();
    }

    if (error instanceof CredentialRefreshUnavailableError) {
      throw new McpGrantUnavailableError();
    }

    throw error;
  }

  private async challenge(
    response: UndiciResponse,
    grant: McpAccessGrant,
  ): Promise<void> {
    const { error, scope } = extractWWWAuthenticateParams(
      new Response(null, { headers: Object.fromEntries(response.headers) }),
    );

    if (error !== 'insufficient_scope') return;

    // The store keeps only a valid scope. A failed write leaves the server
    // `auth`: the scope only helps the next login.
    const settled = await this.deps.access
      .recordChallengeScope(grant, scope)
      .catch(() => true);

    // A scope that a peer's refresh kept from the store is met again by a
    // later request, which records it: this challenge is not lost access.
    if (settled) await this.loseAccess(grant);
  }
}

/**
 * The fetch of one OAuth MCP connection (design D2). Stead owns the token:
 * it reads the grant before each request and sends it only to the origin of
 * the recorded resource. A rejection of a request that is not a tool call
 * gets one recovery; a second one is lost access, unless the request named a
 * session. A tool call is never sent again. `403 insufficient_scope` starts no refresh.
 */
export function createOAuthConnectionFetch(
  deps: OAuthConnectionFetchDeps,
): typeof fetch {
  const connection = new OAuthConnection(deps);

  return (input: string | URL | Request, init?: RequestInit) =>
    connection.request(input, init);
}
