import { listChats } from "../api/generated/chats/chats";
import { listCheckouts } from "../api/generated/checkouts/checkouts";
import { getMemory } from "../api/generated/memory/memory";
import { listOrgUnits } from "../api/generated/org-units/org-units";
import {
  listProjectRepositories,
  listProjects,
} from "../api/generated/projects/projects";
import {
  listAdministrationReports,
  listReports,
} from "../api/generated/reports/reports";
import { listRepositories } from "../api/generated/repositories/repositories";
import { getTelegramChannel } from "../api/generated/telegram/telegram";
import type { Prefetch } from "../api/server-prefetch";
import { type ChatListFilters, chatQueryKeys } from "./chat/queries";
import { checkoutQueryKeys } from "./checkouts/queries";
import {
  ownerMcpQueryKeys,
  readOwnerMcpSettings,
} from "./mcp-oauth/owner-settings";
import { memoryQueryKeys } from "./memory/queries";
import { orgUnitsQueryKeys } from "./org-units/queries";
import { projectQueryKeys } from "./project/queries";
import { reportQueryKeys } from "./reports/queries";
import { repositoryQueryKeys } from "./repositories/queries";
import { telegramQueryKeys } from "./telegram/queries";

/*
 * Server-side reads for single pages, beside the shell's
 * (`shell/server.ts`). Each entry uses the key and the result shape of its
 * browser query (`<feature>/queries.ts`); change them together.
 *
 * Prefetch here only what the page itself renders. A layout component that
 * comes after the page in the tree (session details) can render before the
 * page's data arrives on the server and after it in the browser, which is a
 * hydration mismatch; its data belongs in the shell's reads. One that comes
 * before the page (the rails) renders before that data on both sides and
 * updates once hydration is done: the projects rail reads the project
 * page's archive-inclusive list that way.
 *
 * The account page's session list is deliberately absent: it is security
 * state, read by the browser on every visit.
 */

// The lists a rail opens on: its Pinned section, then the Active view
// (`chat-list-view.tsx`).
const PINNED = { pinned: "only", archived: "with" } as const;
const ACTIVE = { pinned: "exclude" } as const;

/** Memory settings. */
export const prefetchMemory: Prefetch = (client, { options, serverFetch }) => [
  client.prefetchQuery({
    queryKey: memoryQueryKeys.mine(),
    queryFn: () => getMemory(options, serverFetch),
  }),
];

/** Telegram settings: the channel and the owner's link. */
export const prefetchTelegram: Prefetch = (
  client,
  { options, serverFetch },
) => [
  client.prefetchQuery({
    queryKey: telegramQueryKeys.mine(),
    queryFn: () => getTelegramChannel(options, serverFetch),
  }),
];

/** Reports settings: the first page of every type. */
export const prefetchReports: Prefetch = (client, { options, serverFetch }) => [
  client.prefetchInfiniteQuery({
    queryKey: reportQueryKeys.mine(null),
    queryFn: () => listReports({}, options, serverFetch),
    initialPageParam: undefined,
  }),
];

/** MCP servers settings: the owner's servers, logins, and grant bindings. */
export const prefetchOwnerMcpSettings: Prefetch = (
  client,
  { options, serverFetch },
) => [
  client.prefetchQuery({
    queryKey: ownerMcpQueryKeys.settings(),
    queryFn: () => readOwnerMcpSettings(options, serverFetch),
  }),
];

/** Administration: the first page of the reports of all users. */
export const prefetchAdministrationReports: Prefetch = (
  client,
  { options, serverFetch },
) => [
  client.prefetchInfiniteQuery({
    queryKey: reportQueryKeys.administration(null),
    queryFn: () => listAdministrationReports({}, options, serverFetch),
    initialPageParam: undefined,
  }),
];

/** Administration: the organization tree. */
export const prefetchOrgUnits: Prefetch = (
  client,
  { options, serverFetch },
) => [
  client.prefetchQuery({
    queryKey: orgUnitsQueryKeys.lists(),
    queryFn: () => listOrgUnits(options, serverFetch),
  }),
];

/** The repositories page: the catalog and every checkout. */
export const prefetchRepositories: Prefetch = (
  client,
  { options, serverFetch },
) => [
  client.prefetchQuery({
    queryKey: repositoryQueryKeys.list(),
    queryFn: () => listRepositories(options, serverFetch),
  }),
  client.prefetchQuery({
    queryKey: checkoutQueryKeys.list(),
    queryFn: () => listCheckouts(undefined, options, serverFetch),
  }),
];

/** One project's page: the project, its chats and its linked repositories. */
export function prefetchProject(projectId: string): Prefetch {
  // The id comes from the address, and it becomes part of a request path.
  const pathId = encodeURIComponent(projectId);

  return (client, read) => [
    ...prefetchRepositories(client, read),
    ...prefetchProjectReads(projectId, pathId)(client, read),
  ];
}

function prefetchProjectReads(projectId: string, pathId: string): Prefetch {
  return (client, { options, serverFetch }) => [
    client.prefetchQuery({
      queryKey: projectQueryKeys.filtered({ archived: "with" }),
      queryFn: () => listProjects({ archived: "with" }, options, serverFetch),
    }),
    client.prefetchQuery({
      queryKey: projectQueryKeys.links(projectId),
      queryFn: () => listProjectRepositories(pathId, options, serverFetch),
    }),
    ...[PINNED, ACTIVE].map((view) => {
      const filters: ChatListFilters = { projectId, ...view };

      return client.prefetchInfiniteQuery({
        queryKey: chatQueryKeys.infinite(filters),
        queryFn: () => listChats(filters, options, serverFetch),
        initialPageParam: undefined,
      });
    }),
  ];
}
