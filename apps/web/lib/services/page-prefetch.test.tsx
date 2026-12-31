// @vitest-environment jsdom

import {
  dehydrate,
  hydrate,
  QueryClient,
  QueryClientProvider,
  type UseQueryResult,
} from "@tanstack/react-query";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  chatListFilters,
  listViewFilters,
  PINNED_LIST_FILTERS,
  pinnedChatsFilters,
} from "@/app/(app)/(chat)/components/chat-list-view";

import type { Prefetch, ServerRead } from "../api/server-prefetch";
import { useCurrentSession, useMe } from "./auth/queries";
import { useChatsQuery } from "./chat/queries";
import { useCheckoutsQuery } from "./checkouts/queries";
import { useMachinesQuery } from "./machines/queries";
import { useOwnerMcpSettings } from "./mcp-oauth/owner-settings";
import { useMemoryQuery } from "./memory/queries";
import { useModelsQuery } from "./models/queries";
import { useOrgUnitsQuery } from "./org-units/queries";
import {
  prefetchMemory,
  prefetchOrgUnits,
  prefetchOwnerMcpSettings,
  prefetchProject,
  prefetchRepositories,
  prefetchAdministrationReports,
  prefetchReports,
  prefetchTelegram,
} from "./page-prefetch";
import { usePermissionModesQuery } from "./permission-modes/queries";
import { usePersonalizationQuery } from "./personalization/queries";
import { usePins } from "./pins/queries";
import {
  useProjectById,
  useProjectRepositoryLinksQuery,
  useProjectsQuery,
} from "./project/queries";
import { useQuietHoursQuery } from "./quiet-hours/queries";
import { useRepositoriesQuery } from "./repositories/queries";
import {
  useAdministrationReportsQuery,
  useReportsQuery,
} from "./reports/queries";
import { prefetchShell } from "./shell/server";
import { useTelegramChannel } from "./telegram/queries";

// Endpoints whose body is one object; every other read returns a list.
const OBJECT_ENDPOINT =
  /\/(me|current|personalization|quiet-hours|models|permission-modes|memory|telegram)$/;

// An endpoint whose body holds its list under the name of the path.
const NAMED_LIST_ENDPOINT = /\/me\/mcp\/(\w+)$/;

/** One fake API for both sides: every body names the request it answers, so
 *  a read cached in another shape or under another key compares unequal. */
const fakeApi: typeof fetch = (input) => {
  const url = new URL(
    input instanceof Request ? input.url : String(input),
    "http://api.test",
  );

  // The query string is part of the answer, so a prefetch that drops a
  // filter its browser query sends compares unequal too.
  const request = `${url.pathname}${url.search}`;

  const listName = NAMED_LIST_ENDPOINT.exec(url.pathname)?.[1];

  if (listName !== undefined) {
    return Promise.resolve(Response.json({ [listName]: [{ id: request }] }));
  }

  return Promise.resolve(
    Response.json(
      OBJECT_ENDPOINT.test(url.pathname) ? { request } : [{ id: request }],
    ),
  );
};

const serverRead: ServerRead = { options: {}, serverFetch: fakeApi };

/**
 * Runs a server prefetch, carries its result through dehydration as the
 * page's HTML does, and returns a browser client holding it.
 */
async function hydratedClient(prefetch: Prefetch): Promise<QueryClient> {
  const server = new QueryClient();
  await Promise.all(prefetch(server, serverRead));

  const browser = new QueryClient({
    defaultOptions: { queries: { staleTime: 60_000 } },
  });

  hydrate(browser, dehydrate(server));

  return browser;
}

type Queries = () => Record<string, Pick<UseQueryResult, "data" | "status">>;

function renderQueries(client: QueryClient, useQueries: Queries) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );

  return renderHook(useQueries, { wrapper }).result;
}

const dataOf = (queries: ReturnType<Queries>) =>
  Object.fromEntries(
    Object.entries(queries).map(([name, query]) => [name, query.data]),
  );

/**
 * The browser queries' data on their first render after the prefetch was
 * hydrated, beside the data the same queries fetch for themselves from the
 * same API. Equal maps mean each prefetch used its browser query's key and
 * stored the shape that query produces.
 */
async function compareWithBrowser(prefetch: Prefetch, useQueries: Queries) {
  // A query the prefetch missed would fetch; this never answers, so what the
  // hooks report first can only have come from the server.
  vi.stubGlobal("fetch", () => new Promise(() => {}));

  const hydrated = dataOf(
    renderQueries(await hydratedClient(prefetch), useQueries).current,
  );

  vi.stubGlobal("fetch", fakeApi);
  const fetched = renderQueries(new QueryClient(), useQueries);

  await waitFor(() =>
    expect(
      Object.values(fetched.current).every(
        (query) => query.status === "success",
      ),
    ).toBe(true),
  );

  return { hydrated, fetched: dataOf(fetched.current) };
}

describe("server prefetches hydrate the browser queries", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("the shell's reads, as the rails and the composer ask for them", async () => {
    const { hydrated, fetched } = await compareWithBrowser(
      prefetchShell,
      () => ({
        me: useMe(),
        currentSession: useCurrentSession(),
        personalization: usePersonalizationQuery(),
        quietHours: useQuietHoursQuery(),
        pins: usePins(),
        projects: useProjectsQuery(),
        pinnedProjects: useProjectsQuery(PINNED_LIST_FILTERS),
        activeProjects: useProjectsQuery(listViewFilters("active")),
        models: useModelsQuery(),
        permissionModes: usePermissionModesQuery(),
        machines: useMachinesQuery(),
        pinnedChats: useChatsQuery(pinnedChatsFilters()),
        activeChats: useChatsQuery(chatListFilters("active")),
      }),
    );

    expect(hydrated).toEqual(fetched);
  });

  it.each([
    ["memory", prefetchMemory, () => ({ memory: useMemoryQuery() })],
    [
      "Telegram",
      prefetchTelegram,
      () => ({ channel: useTelegramChannel({ waiting: false }) }),
    ],
    [
      "MCP servers",
      prefetchOwnerMcpSettings,
      () => ({ settings: useOwnerMcpSettings() }),
    ],
    ["reports", prefetchReports, () => ({ reports: useReportsQuery(null) })],
    [
      "administration reports",
      prefetchAdministrationReports,
      () => ({ reports: useAdministrationReportsQuery(null) }),
    ],
    ["organizations", prefetchOrgUnits, () => ({ units: useOrgUnitsQuery() })],
    [
      "repositories",
      prefetchRepositories,
      () => ({
        repositories: useRepositoriesQuery(),
        checkouts: useCheckoutsQuery(),
      }),
    ],
  ])("the %s page's reads", async (_page, prefetch, useQueries) => {
    const { hydrated, fetched } = await compareWithBrowser(
      prefetch,
      useQueries,
    );

    expect(hydrated).toEqual(fetched);
  });

  it("the project page's reads, as the page asks for them", async () => {
    const id = "project-1";

    const { hydrated, fetched } = await compareWithBrowser(
      prefetchProject(id),
      () => ({
        projects: (() => {
          const { projects } = useProjectById(id);

          return {
            status: projects === undefined ? "pending" : "success",
            data: projects,
          } as const;
        })(),
        links: useProjectRepositoryLinksQuery(id),
        pinnedChats: useChatsQuery(pinnedChatsFilters(id)),
        activeChats: useChatsQuery(chatListFilters("active", id)),
      }),
    );

    expect(hydrated).toEqual(fetched);
  });
});
