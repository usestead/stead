import type { QueryClient } from "@tanstack/react-query";
import { z } from "zod";

import { getGetCurrentUserUrl } from "./generated/auth/auth";
import type { PublicUserResponse } from "./generated/models";
import { getApiUrl } from "./url";

export { buildApiUrl, getApiUrl } from "./url";

export const currentUserKey = ["auth", "me"] as const;
const SESSION_LOCK = "stead:session-cookie";
const userIdentity = z.object({ id: z.string() });

type SessionCheck =
  | { kind: "valid"; response: Response }
  | { kind: "ended" }
  | { kind: "unavailable" };

let sessionCheck: Promise<SessionCheck> | undefined;

const CREDENTIAL_SUBMISSION_PATHS = ["/auth/v1/login", "/auth/v1/register"];

let queryClient: QueryClient | undefined;
let redirectingToLogin = false;

export function registerApiQueryClient(client: QueryClient): void {
  queryClient = client;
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

  if (!locks)
    throw new Error("This browser cannot coordinate password changes");

  return locks.request(SESSION_LOCK, rotate);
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
