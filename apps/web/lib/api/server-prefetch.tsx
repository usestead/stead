import {
  dehydrate,
  HydrationBoundary,
  QueryClient,
} from "@tanstack/react-query";
import { cookies } from "next/headers";

import { createServerFetch } from "./fetch";

const SESSION_COOKIE_NAME = "stead_session";

// A page waits this long for its data before it renders without it.
const PREFETCH_TIMEOUT_MS = 2000;

/** What a server-side read passes to a generated endpoint function. */
export type ServerRead = { options: RequestInit; serverFetch: typeof fetch };

/** Starts the reads of one area; each fills its browser query's key. */
export type Prefetch = (
  client: QueryClient,
  read: ServerRead,
) => Array<Promise<void>>;

/** The request's session as a server-side read; null when signed out. */
async function serverRead(): Promise<ServerRead | null> {
  const session = (await cookies()).get(SESSION_COOKIE_NAME)?.value;

  if (!session) return null;

  return {
    options: {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${session}` },
      cache: "no-store",
      signal: AbortSignal.timeout(PREFETCH_TIMEOUT_MS),
    },
    serverFetch: createServerFetch(globalThis.fetch),
  };
}

/**
 * Runs `prefetch` with the request's session and hydrates the results into
 * the browser's query cache, so the first HTML already holds that data and
 * nothing is filled in after hydration.
 *
 * A read that fails or runs out of time is left out and the browser query
 * fetches it as before; that includes a 401, which only the browser can act
 * on. This never throws and never redirects. The client is made per request:
 * its data is the signed-in owner's.
 */
export async function PrefetchBoundary({
  prefetch,
  children,
}: {
  prefetch: Prefetch;
  children: React.ReactNode;
}) {
  const read = await serverRead();
  const client = new QueryClient();

  if (read) await Promise.all(prefetch(client, read));

  return (
    <HydrationBoundary state={dehydrate(client)}>{children}</HydrationBoundary>
  );
}
