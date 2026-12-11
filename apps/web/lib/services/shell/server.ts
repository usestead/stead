import type { QueryClient } from "@tanstack/react-query";

import {
  getCurrentSession,
  getCurrentUser,
} from "../../api/generated/auth/auth";
import { listChats } from "../../api/generated/chats/chats";
import { listMachines } from "../../api/generated/machines/machines";
import { listModels } from "../../api/generated/models/models";
import { listPermissionModes } from "../../api/generated/permission-modes/permission-modes";
import { getPersonalization } from "../../api/generated/personalization/personalization";
import { listPins } from "../../api/generated/pins/pins";
import { listProjects } from "../../api/generated/projects/projects";
import { getQuietHours } from "../../api/generated/quiet-hours/quiet-hours";
import { getApiErrorStatus } from "../../api/errors";
import type { Prefetch, ServerRead } from "../../api/server-prefetch";
import { authQueryKeys } from "../auth/queries";
import { type ChatListFilters, chatQueryKeys } from "../chat/queries";
import { machinesQueryKeys } from "../machines/queries";
import { modelQueryKeys } from "../models/queries";
import { permissionModesQueryKey } from "../permission-modes/queries";
import { personalizationQueryKeys } from "../personalization/queries";
import { pinQueryKeys } from "../pins/queries";
import { type ProjectListFilters, projectQueryKeys } from "../project/queries";
import { quietHoursQueryKeys } from "../quiet-hours/queries";

// The two lists the chats rail opens on (`chat-list-view.tsx`).
const PINNED_CHATS: ChatListFilters = { pinned: "only", archived: "with" };
const ACTIVE_CHATS: ChatListFilters = { pinned: "exclude" };
const PINNED_PROJECTS: ProjectListFilters = PINNED_CHATS;
const ACTIVE_PROJECTS: ProjectListFilters = ACTIVE_CHATS;

/** Who is signed in and their own settings. */
function prefetchOwner(
  client: QueryClient,
  { options, serverFetch }: ServerRead,
): Array<Promise<void>> {
  return [
    client.prefetchQuery({
      queryKey: authQueryKeys.me,
      queryFn: () => getCurrentUser(options, serverFetch),
    }),
    client.prefetchQuery({
      queryKey: authQueryKeys.currentSession,
      queryFn: () => getCurrentSession(options, serverFetch),
    }),
    client.prefetchQuery({
      queryKey: personalizationQueryKeys.mine(),
      queryFn: () => getPersonalization(options, serverFetch),
    }),
    client.prefetchQuery({
      queryKey: quietHoursQueryKeys.mine(),
      queryFn: () => getQuietHours(options, serverFetch),
    }),
  ];
}

/** What the rails and the composer list. */
function prefetchLists(
  client: QueryClient,
  { options, serverFetch }: ServerRead,
): Array<Promise<void>> {
  return [
    client.prefetchQuery({
      queryKey: pinQueryKeys.list(),
      queryFn: () => listPins(options, serverFetch),
    }),
    // Every project (the composer's picker), then the projects rail's
    // Pinned section and Active list: the rail sits in the chats layout,
    // above any page that could read them for it.
    ...[undefined, PINNED_PROJECTS, ACTIVE_PROJECTS].map((filters) =>
      client.prefetchQuery({
        queryKey: projectQueryKeys.filtered(filters),
        queryFn: () => listProjects(filters, options, serverFetch),
      }),
    ),
    client.prefetchQuery({
      queryKey: modelQueryKeys.all,
      queryFn: () => listModels(options, serverFetch),
    }),
    client.prefetchQuery({
      queryKey: permissionModesQueryKey,
      queryFn: () => listPermissionModes(options, serverFetch),
    }),
    client.prefetchQuery({
      queryKey: machinesQueryKeys.list(),
      // An instance without Machines has no route (`fetchMachines`).
      queryFn: () =>
        listMachines(options, serverFetch).catch((error: unknown) => {
          if (getApiErrorStatus(error) === 404) return [];
          throw error;
        }),
    }),
    ...[PINNED_CHATS, ACTIVE_CHATS].map((filters) =>
      client.prefetchInfiniteQuery({
        queryKey: chatQueryKeys.infinite(filters),
        queryFn: () => listChats(filters, options, serverFetch),
        initialPageParam: undefined,
      }),
    ),
  ];
}

/**
 * What the signed-in shell and the composer ask for when they mount: the
 * owner's name, chats, pins and models. Each entry uses the key and the
 * result shape of its browser query (`../<feature>/queries.ts`); change them
 * together.
 */
export const prefetchShell: Prefetch = (client, read) => [
  ...prefetchOwner(client, read),
  ...prefetchLists(client, read),
];
