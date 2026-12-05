import type { QueryClient } from "@tanstack/react-query";
import { z } from "zod";

import { getGetCurrentUserUrl } from "./generated/auth/auth";
import type { PublicUserResponse } from "./generated/models";

export const currentUserKey = ["auth", "me"] as const;
const SESSION_LOCK = "stead:session-cookie";
const userIdentity = z.object({ id: z.string() });

type SessionCheck =
  | { kind: "valid"; response: Response }
  | { kind: "ended" }
  | { kind: "unavailable" };

let pendingRotation: Promise<unknown> | undefined;
let sessionCheck: Promise<SessionCheck> | undefined;

const DEV_API_PORT = "3001";
const CREDENTIAL_SUBMISSION_PATHS = ["/auth/v1/login", "/auth/v1/register"];

let queryClient: QueryClient | undefined;
let redirectingToLogin = false;

export function registerApiQueryClient(client: QueryClient): void {
  queryClient = client;
}

/**
 * In development without NEXT_PUBLIC_API_URL, the API is assumed on the same
 * host as the page: a browser that opened the app at a LAN or Tailscale
 * address reaches the API there too, and the session cookie stays on the
 * host the page was served from. The server side uses localhost.
 */
function defaultDevApiUrl(): string {
  const hostname =
    typeof window === "undefined" ? "localhost" : window.location.hostname;

  return `http://${hostname}:${DEV_API_PORT}`;
}

export function getApiUrl(): string {
  const configured = process.env.NEXT_PUBLIC_API_URL?.trim();

  const apiUrl =
    configured ||
    (process.env.NODE_ENV !== "production" ? defaultDevApiUrl() : undefined);

  if (!apiUrl) {
    throw new Error("NEXT_PUBLIC_API_URL is required");
  }

  return apiUrl.replace(/\/+$/, "");
}

/** Resolve an API-relative path for the explicit stream transports. */
export function buildApiUrl(path: string): string {
  const normalizedPath = path.startsWith("/") ? path.slice(1) : path;

  return `${getApiUrl()}/${normalizedPath}`;
}

function resolveApiUrl(input: RequestInfo | URL): string {
  const value = input instanceof Request ? input.url : input.toString();

  try {
    return new URL(value).toString();
  } catch {
    return new URL(value, `${getApiUrl()}/`).toString();
  }
}

function createResolvedRequest(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  credentials: RequestCredentials | undefined,
): Request {
  const requestInput = input instanceof Request ? input : resolveApiUrl(input);

  const requestInit =
    credentials === undefined ? init : { ...init, credentials };

  return new Request(requestInput, requestInit);
}

function isCredentialSubmission(requestUrl: string): boolean {
  try {
    const { pathname } = new URL(requestUrl);

    return CREDENTIAL_SUBMISSION_PATHS.some((path) => pathname.endsWith(path));
  } catch {
    return false;
  }
}

export function handleUnauthorizedResponse(): void {
  if (redirectingToLogin) return;
  queryClient?.clear();

  // `globalThis.window` is a property read (safe even when absent), unlike
  // the bare `window` identifier — reading that directly during SSR (where
  // it was never declared) throws a ReferenceError instead of evaluating to
  // `undefined`.
  if (globalThis.window === undefined) {
    return;
  }

  redirectingToLogin = true;
  const { pathname, search } = window.location;
  const onAuthPage = pathname === "/login" || pathname === "/register";

  const target = onAuthPage
    ? "/login"
    : `/login?callbackUrl=${encodeURIComponent(`${pathname}${search}`)}`;

  window.location.assign(target);
}

/** Hold the cross-tab lock until fetch has applied the replacement cookie. */
export async function withSessionRotation<T>(
  rotate: () => Promise<T>,
): Promise<T> {
  const locks = globalThis.navigator?.locks;

  if (locks) return locks.request(SESSION_LOCK, rotate);

  const rotation = Promise.resolve(pendingRotation)
    .catch(() => undefined)
    .then(rotate);

  pendingRotation = rotation;

  try {
    return await rotation;
  } finally {
    if (pendingRotation === rotation) pendingRotation = undefined;
  }
}

async function probeBrowserSession(
  fetchImpl: typeof fetch,
): Promise<SessionCheck> {
  try {
    const expectedUser =
      queryClient?.getQueryData<PublicUserResponse>(currentUserKey)?.id;

    const response = await createOptionalAuthFetch(fetchImpl)(
      getGetCurrentUserUrl(),
      {
        cache: "no-store",
        signal: AbortSignal.timeout(5000),
      },
    );

    if (response.status === 401) return { kind: "ended" };

    if (!response.ok) return { kind: "unavailable" };

    const identity = userIdentity.safeParse(await response.clone().json());

    if (!identity.success) return { kind: "unavailable" };

    if (expectedUser !== undefined && identity.data.id !== expectedUser) {
      return { kind: "ended" };
    }

    return { kind: "valid", response };
  } catch {
    return { kind: "unavailable" };
  }
}

/** A response can describe an older cookie. Check the browser after rotation. */
export function confirmBrowserSession(
  fetchImpl = globalThis.fetch,
): Promise<SessionCheck> {
  if (globalThis.window === undefined || redirectingToLogin) {
    return Promise.resolve({ kind: "ended" });
  }

  if (sessionCheck) return sessionCheck;

  const locks = globalThis.navigator?.locks;
  const check = () => probeBrowserSession(fetchImpl);

  const probe = async (): Promise<SessionCheck> => {
    if (locks)
      return await locks.request(SESSION_LOCK, { mode: "shared" }, check);

    await Promise.resolve(pendingRotation).catch(() => undefined);

    return check();
  };

  sessionCheck = probe()
    .then((result) => {
      if (result.kind === "ended" && !redirectingToLogin)
        handleUnauthorizedResponse();

      return result;
    })
    .finally(() => {
      sessionCheck = undefined;
    });

  return sessionCheck;
}

export function createAuthenticatedBrowserFetch(
  fetchImpl: typeof fetch,
  send: (action: () => Promise<Response>) => Promise<Response> = (action) =>
    action(),
): typeof fetch {
  return async (input, init) => {
    const request = createResolvedRequest(input, init, "include");
    const response = await send(() => fetchImpl(request));

    if (response.status === 401 && !isCredentialSubmission(request.url)) {
      const session = await confirmBrowserSession(fetchImpl);

      if (
        session.kind === "valid" &&
        new URL(request.url).pathname.endsWith(getGetCurrentUserUrl())
      ) {
        return session.response.clone();
      }
    }

    return response;
  };
}

/** Fetch entrypoint retained for the explicit stream transports. */
export function authAwareFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  return createAuthenticatedBrowserFetch(globalThis.fetch)(input, init);
}

export function createOptionalAuthFetch(fetchImpl: typeof fetch): typeof fetch {
  return async (input, init) => {
    const request = createResolvedRequest(input, init, "include");

    return fetchImpl(request);
  };
}

export function createServerFetch(fetchImpl: typeof fetch): typeof fetch {
  return async (input, init) => {
    const request = createResolvedRequest(input, init, undefined);

    return fetchImpl(request);
  };
}
