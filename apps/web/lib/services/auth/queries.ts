import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  changePassword,
  getCurrentSession,
  getCurrentUser,
  listSessions,
  loginUser,
  logoutUser,
  registerUser,
  revokeSession,
  revokeSessions,
} from "../../api/generated/auth/auth";
import { getApiErrorStatus } from "../../api/errors";
import {
  createAuthenticatedBrowserFetch,
  createOptionalAuthFetch,
  currentUserKey,
  handleUnauthorizedResponse,
  withSessionRotation,
} from "../../api/fetch";
import type {
  AuthTokenResponse,
  ChangePasswordDto,
  CurrentUserResponse,
  PublicUserResponse,
} from "../../api/generated/models";
import { InvalidCredentialsError } from "./errors";

export type { AuthTokenResponse, PublicUserResponse };

export { isInvalidCredentialsError } from "./errors";

export const authQueryKeys = {
  me: currentUserKey,
  sessions: ["auth", "sessions"] as const,
  // Under `sessions`, so invalidating the list refreshes this session too.
  currentSession: ["auth", "sessions", "current"] as const,
};

function authenticatedFetch(): typeof fetch {
  return createAuthenticatedBrowserFetch(globalThis.fetch);
}

function optionalAuthFetch(): typeof fetch {
  return createOptionalAuthFetch(globalThis.fetch);
}

export async function fetchMe(): Promise<CurrentUserResponse> {
  return getCurrentUser(undefined, authenticatedFetch());
}

export async function login(input: {
  email: string;
  password: string;
}): Promise<AuthTokenResponse> {
  try {
    return await loginUser(input, undefined, authenticatedFetch());
  } catch (error) {
    if (getApiErrorStatus(error) === 401) {
      throw new InvalidCredentialsError();
    }

    throw error;
  }
}

export async function register(input: {
  name: string;
  email: string;
  password: string;
}): Promise<AuthTokenResponse> {
  return registerUser(input, undefined, authenticatedFetch());
}

export async function logout(): Promise<void> {
  // Always clear client auth state + redirect, even if the server revoke fails
  // (network/5xx) — otherwise the UI is stranded thinking it's still signed in.
  try {
    await logoutUser(undefined, authenticatedFetch());
  } finally {
    handleUnauthorizedResponse();
  }
}

export function useSessions() {
  return useQuery({
    queryKey: authQueryKeys.sessions,
    queryFn: async ({ signal }) =>
      (await listSessions({ signal, cache: "no-store" }, authenticatedFetch()))
        .sessions,
    retry: false,
  });
}

/** This browser's own session, for what the shell shows about it. */
export function useCurrentSession() {
  return useQuery({
    queryKey: authQueryKeys.currentSession,
    queryFn: ({ signal }) =>
      getCurrentSession({ signal, cache: "no-store" }, authenticatedFetch()),
    retry: false,
  });
}

export function useRevokeOtherSessions() {
  const client = useQueryClient();

  return useMutation({
    mutationFn: (id: string | null) =>
      id === null
        ? revokeSessions({ scope: "others" }, undefined, authenticatedFetch())
        : revokeSession(
            encodeURIComponent(id),
            undefined,
            authenticatedFetch(),
          ),
    onSuccess: () =>
      client.invalidateQueries({ queryKey: authQueryKeys.sessions }),
  });
}

export async function updatePassword(input: ChangePasswordDto): Promise<void> {
  const rotationFetch = createAuthenticatedBrowserFetch(
    globalThis.fetch,
    withSessionRotation,
  );
  // A 401 must be checked after the rotation lock is released.

  await changePassword(input, undefined, rotationFetch);
}

export function useMe() {
  return useQuery({
    queryKey: authQueryKeys.me,
    queryFn: fetchMe,
    staleTime: 0,
    refetchOnMount: "always",
  });
}

/**
 * Like `fetchMe`, but for a page reachable WITHOUT a session (e.g. the
 * public /shared/[id] view): a 401 here means "not signed in", not "session
 * revoked, redirect to login". Uses the optional-auth policy so the shared
 * browser policy never clears the cache or redirects on this expected result.
 */
export async function fetchMeOptional(): Promise<PublicUserResponse | null> {
  try {
    return await getCurrentUser(undefined, optionalAuthFetch());
  } catch (error) {
    if (getApiErrorStatus(error) === 401) {
      return null;
    }

    throw error;
  }
}

export function useMeOptional() {
  return useQuery({
    queryKey: [...authQueryKeys.me, "optional"],
    queryFn: fetchMeOptional,
    staleTime: 0,
    retry: false,
  });
}
