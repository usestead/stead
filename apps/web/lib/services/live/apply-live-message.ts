import type {
  InfiniteData,
  QueryClient,
  QueryKey,
} from "@tanstack/react-query";

import type {
  ChatDeliveriesResponse,
  SubagentsResponse,
} from "../../api/generated/models";
import { activeRunsQueryKeys } from "../chat/active-runs";
import {
  chatListFiltersFromKey,
  chatQueryKeys,
  type ChatResponse,
} from "../chat/queries";
import type { ChatSearchResult } from "../chat/search";
import { chatLinksQueryKeys } from "../chat-links/queries";
import { chatJobsQueryKeys, chatMonitorsQueryKeys } from "../jobs/queries";
import { machinesQueryKeys } from "../machines/queries";
import { pinQueryKeys } from "../pins/queries";
import type { PinnedItem } from "../pins/types";
import {
  projectListFiltersFromKey,
  projectQueryKeys,
} from "../project/queries";
import type { ProjectResponse } from "../project/types";
import { subagentsQueryKeys } from "../subagents/queries";
import type {
  ChatListItemResponse,
  LiveMessage,
  MachineResponse,
} from "../../api/live-generated/live-protocol";

/**
 * Applies one live record update to the TanStack Query caches, so the UI
 * changes without refetching where the update can be applied locally:
 *
 * - a chat or project record replaces its cached copy in every list whose
 *   filters it matches, is inserted where it now matches, and is removed
 *   where it no longer does; lists re-sort by `updatedAt`, except
 *   pinned-only lists, which keep pin order;
 * - a chat upsert invalidates that Chat's jobs query, whose endpoint includes
 *   job state changed by the same transaction;
 * - pinned-item cards and search results take the new title or name;
 * - a deletion removes the record everywhere;
 * - `chat.deliveries` replaces the Chat's pending-item list and its queue pause;
 * - `pins.replaced` replaces the pin list;
 * - `machine.upserted` replaces the Machine with that name in the Machines
 *   list, or appends it when the list does not have it yet; `machine.deleted`
 *   drops it.
 *
 * A list whose membership depends on pin state the client does not have, and
 * any pin-filtered list after the pin set changes, is invalidated instead:
 * one refetch where client-side filtering could be wrong. Run messages are
 * handled by the active-runs provider.
 */
export function applyLiveMessage(
  queryClient: QueryClient,
  message: LiveMessage,
): void {
  switch (message.type) {
    case "chat.upserted":
      return applyChatUpserted(queryClient, message.chat);
    case "chat.deleted":
      return removeChat(queryClient, message.chatId);
    case "chat.deliveries":
      return writeLiveData(
        queryClient,
        chatQueryKeys.deliveries(message.chatId),
        {
          items: message.items,
          paused: message.paused,
        },
      );
    case "machine.upserted":
      return applyMachine(queryClient, message.machine);
    case "machine.deleted":
      return removeMachine(queryClient, message.name);
    case "project.upserted":
      return applyProject(queryClient, message.project);
    case "project.deleted":
      return removeProject(queryClient, message.projectId);
    case "pins.replaced":
      return applyPins(queryClient, message.items);
    case "resync":
      return invalidateOwnerLists(queryClient);
    case "run.updated":
    case "run.progress":
      return;
  }
}

/** A changed Chat, and the jobs, monitors and links a Run of it may have
 *  changed. */
function applyChatUpserted(
  queryClient: QueryClient,
  chat: Extract<LiveMessage, { type: "chat.upserted" }>["chat"],
): void {
  applyChat(queryClient, chat);

  if (chat.spawnedByChatId !== null) {
    void cancelAndRefetch(queryClient, {
      queryKey: subagentsQueryKeys.chat(chat.spawnedByChatId),
    });
  }

  void queryClient.invalidateQueries({
    queryKey: chatJobsQueryKeys.chat(chat.id),
    exact: true,
  });
  void cancelAndRefetch(queryClient, {
    queryKey: chatMonitorsQueryKeys.chat(chat.id),
    exact: true,
  });
  void cancelAndRefetch(queryClient, {
    queryKey: chatLinksQueryKeys.chat(chat.id),
    exact: true,
  });
}

/**
 * A first read still in flight may predate the change; without cached
 * data, invalidation would reuse it, so cancel it before reading again.
 */
async function cancelAndRefetch(
  queryClient: QueryClient,
  filters: { queryKey: ReadonlyArray<unknown>; exact?: boolean },
): Promise<void> {
  await queryClient.cancelQueries(filters);
  await queryClient.invalidateQueries(filters);
}

/** Every owner-scoped cache a missed message could have changed. */
export function invalidateOwnerLists(queryClient: QueryClient): void {
  // `chatQueryKeys.all` covers lists and every chat's detail and messages:
  // a Run that finished while disconnected changed the open transcript too.
  // Jobs and monitors also need a refetch because resync can hide a missed
  // chat upsert.
  for (const queryKey of [
    chatQueryKeys.all,
    chatJobsQueryKeys.all,
    machinesQueryKeys.list(),
    pinQueryKeys.list(),
    projectQueryKeys.lists(),
    activeRunsQueryKeys.all,
  ]) {
    void queryClient.invalidateQueries({ queryKey });
  }

  void cancelAndRefetch(queryClient, { queryKey: chatMonitorsQueryKeys.all });
  void cancelAndRefetch(queryClient, { queryKey: chatLinksQueryKeys.all });
  void cancelAndRefetch(queryClient, { queryKey: subagentsQueryKeys.all });
}

/**
 * A Run or the deletion of a subagent changes the list of its creator. A list
 * without data can hold a first read that predates the change.
 */
export function refreshSubagentLists(
  queryClient: QueryClient,
  chatId: string,
): void {
  for (const [queryKey, data] of queryClient.getQueriesData<SubagentsResponse>({
    queryKey: subagentsQueryKeys.all,
  })) {
    if (!data || data.items.some((subagent) => subagent.chatId === chatId))
      void cancelAndRefetch(queryClient, { queryKey, exact: true });
  }
}

type PinFilter = "only" | "exclude" | "with" | undefined;

type Membership = boolean | "unknown";

/** Whether a record belongs in a list with these archive and pin filters. */
export function matchesListFilters(
  record: { id: string; archivedAt: string | null },
  filters: { archived?: "only" | "with"; pinned?: PinFilter },
  pinnedIds: ReadonlySet<string> | undefined,
): Membership {
  const archivedOk =
    filters.archived === "with" ||
    (filters.archived === "only"
      ? record.archivedAt !== null
      : record.archivedAt === null);

  if (!archivedOk) return false;

  if (filters.pinned !== "only" && filters.pinned !== "exclude") return true;

  if (!pinnedIds) return "unknown";

  return pinnedIds.has(record.id) === (filters.pinned === "only");
}

function pinnedIdSet(
  queryClient: QueryClient,
): ReadonlySet<string> | undefined {
  const pins = queryClient.getQueryData<Array<PinnedItem>>(pinQueryKeys.list());

  return pins && new Set(pins.map((pin) => pin.itemId));
}

/** `items` with `record` placed, replaced, or removed according to `member`. */
export function placeRecord<T extends { id: string; updatedAt: string }>(
  items: ReadonlyArray<T>,
  record: T,
  member: boolean,
  sortByUpdatedAt: boolean,
): Array<T> {
  const index = items.findIndex((item) => item.id === record.id);

  if (!member) return items.filter((item) => item.id !== record.id);

  if (index >= 0 && !sortByUpdatedAt) {
    return items.map((item) => (item.id === record.id ? record : item));
  }

  const rest = items.filter((item) => item.id !== record.id);

  if (!sortByUpdatedAt) return [record, ...rest];
  const at = rest.findIndex((item) => item.updatedAt < record.updatedAt);

  return at < 0
    ? [...rest, record]
    : [...rest.slice(0, at), record, ...rest.slice(at)];
}

/**
 * Writes a live record into one cached query. The message reports a committed
 * change, but a read already in flight may have taken its snapshot before that
 * commit and would replace this write when it answers, so that read is
 * restarted: the read that answers last then started after the change.
 */
function writeLiveData<T>(
  queryClient: QueryClient,
  queryKey: QueryKey,
  data: T,
): void {
  queryClient.setQueryData(queryKey, data);
  // Through the cache entry: `refetchQueries` skips a query whose observers
  // are all disabled, and its read in flight still answers.
  const query = queryClient.getQueryCache().find({ queryKey, exact: true });

  if (query && query.state.fetchStatus !== "idle") {
    query.fetch(undefined, { cancelRefetch: true }).catch(() => undefined);
  }
}

function chatMembership(
  chat: ChatListItemResponse,
  filters: NonNullable<ReturnType<typeof chatListFiltersFromKey>>,
  pinnedIds: ReadonlySet<string> | undefined,
): Membership {
  // A subagent is reached through the Chat that created it, so no list holds
  // it until the deletion of that Chat releases it.
  if (chat.spawnedByChatId !== null) return false;

  if (filters.projectId !== undefined && filters.projectId !== chat.projectId)
    return false;

  return matchesListFilters(chat, filters, pinnedIds);
}

function applyChat(queryClient: QueryClient, chat: ChatListItemResponse): void {
  const { lastMessage: _lastMessage, ...detail } = chat;
  writeLiveData(queryClient, chatQueryKeys.detail(chat.id), detail);
  const pinnedIds = pinnedIdSet(queryClient);

  for (const [queryKey, data] of queryClient.getQueriesData<
    InfiniteData<Array<ChatResponse>>
  >({ queryKey: chatQueryKeys.lists() })) {
    const filters = chatListFiltersFromKey(queryKey);

    if (!filters || !data) continue;
    const member = chatMembership(chat, filters, pinnedIds);

    if (member === "unknown") {
      void queryClient.invalidateQueries({ queryKey, exact: true });
      continue;
    }

    const sorted = filters.pinned !== "only";
    writeLiveData<InfiniteData<Array<ChatResponse>>>(queryClient, queryKey, {
      ...data,
      pages: data.pages.map((page, index) =>
        index === 0
          ? placeRecord(page, chat, member, sorted)
          : page.filter((item) => item.id !== chat.id),
      ),
    });
  }

  updateSearchResults(queryClient, chat.id, (result) => ({
    ...result,
    title: chat.title,
    updatedAt: chat.updatedAt,
  }));
  updatePinCards(queryClient, chat.id, (pin) =>
    pin.itemType === "chat"
      ? {
          ...pin,
          item: { ...pin.item, title: chat.title, archivedAt: chat.archivedAt },
        }
      : pin,
  );
}

function removeChat(queryClient: QueryClient, chatId: string): void {
  queryClient.removeQueries({
    queryKey: chatQueryKeys.detail(chatId),
    exact: true,
  });

  // No `chat.deliveries` message follows the deletion of its Chat.
  const deliveriesKey = chatQueryKeys.deliveries(chatId);

  if (queryClient.getQueryData(deliveriesKey) !== undefined)
    writeLiveData<ChatDeliveriesResponse>(queryClient, deliveriesKey, {
      items: [],
      paused: false,
    });

  for (const [queryKey, data] of queryClient.getQueriesData<
    InfiniteData<Array<ChatResponse>>
  >({ queryKey: chatQueryKeys.lists() })) {
    if (!chatListFiltersFromKey(queryKey) || !data) continue;
    writeLiveData<InfiniteData<Array<ChatResponse>>>(queryClient, queryKey, {
      ...data,
      pages: data.pages.map((page) =>
        page.filter((item) => item.id !== chatId),
      ),
    });
  }

  updateSearchResults(queryClient, chatId, () => undefined);
  updatePinCards(queryClient, chatId, () => undefined);
  refreshSubagentLists(queryClient, chatId);
}

function applyProject(
  queryClient: QueryClient,
  project: ProjectResponse,
): void {
  const pinnedIds = pinnedIdSet(queryClient);

  for (const [queryKey, data] of queryClient.getQueriesData<
    Array<ProjectResponse>
  >({
    queryKey: projectQueryKeys.lists(),
  })) {
    const filters = projectListFiltersFromKey(queryKey);

    if (!data || !filters) continue;
    const member = matchesListFilters(project, filters, pinnedIds);

    if (member === "unknown") {
      void queryClient.invalidateQueries({ queryKey, exact: true });
      continue;
    }

    writeLiveData(
      queryClient,
      queryKey,
      placeRecord(data, project, member, filters.pinned !== "only"),
    );
  }

  updatePinCards(queryClient, project.id, (pin) =>
    pin.itemType === "project"
      ? {
          ...pin,
          item: {
            ...pin.item,
            name: project.name,
            archivedAt: project.archivedAt,
          },
        }
      : pin,
  );
}

function removeProject(queryClient: QueryClient, projectId: string): void {
  for (const [queryKey, data] of queryClient.getQueriesData<
    Array<ProjectResponse>
  >({
    queryKey: projectQueryKeys.lists(),
  })) {
    if (data) {
      writeLiveData(
        queryClient,
        queryKey,
        data.filter((project) => project.id !== projectId),
      );
    }
  }

  updatePinCards(queryClient, projectId, () => undefined);
  // Chats filed into the project were moved by the server; refetch them.
  void queryClient.invalidateQueries({ queryKey: chatQueryKeys.lists() });
}

function applyPins(queryClient: QueryClient, items: Array<PinnedItem>): void {
  writeLiveData(queryClient, pinQueryKeys.list(), items);
  // Pin-filtered lists change membership and order with the pin set.
  void queryClient.invalidateQueries({
    predicate: ({ queryKey }) =>
      (chatListFiltersFromKey(queryKey) ?? projectListFiltersFromKey(queryKey))
        ?.pinned !== undefined,
  });
}

function applyMachine(
  queryClient: QueryClient,
  machine: MachineResponse,
): void {
  const key = machinesQueryKeys.list();
  const machines = queryClient.getQueryData<Array<MachineResponse>>(key);

  // An unfetched list stays unfetched: its first read already has this
  // record, and seeding it here would show a list missing its siblings.
  if (!machines) return;
  // The API's list is in configuration order, which the client cannot know,
  // so a known Machine keeps its place and a new one is appended.
  writeLiveData(
    queryClient,
    key,
    machines.some((current) => current.name === machine.name)
      ? machines.map((current) =>
          current.name === machine.name ? machine : current,
        )
      : [...machines, machine],
  );
}

function removeMachine(queryClient: QueryClient, name: string): void {
  const key = machinesQueryKeys.list();
  const machines = queryClient.getQueryData<Array<MachineResponse>>(key);

  if (!machines) return;
  writeLiveData(
    queryClient,
    key,
    machines.filter((machine) => machine.name !== name),
  );
}

function updateSearchResults(
  queryClient: QueryClient,
  chatId: string,
  update: (result: ChatSearchResult) => ChatSearchResult | undefined,
): void {
  for (const [queryKey, data] of queryClient.getQueriesData<
    Array<ChatSearchResult>
  >({
    queryKey: chatQueryKeys.lists(),
  })) {
    if (queryKey[2] !== "search" || !data?.some((r) => r.id === chatId))
      continue;
    writeLiveData(
      queryClient,
      queryKey,
      data.flatMap((result) => {
        if (result.id !== chatId) return [result];
        const next = update(result);

        return next ? [next] : [];
      }),
    );
  }
}

function updatePinCards(
  queryClient: QueryClient,
  itemId: string,
  update: (pin: PinnedItem) => PinnedItem | undefined,
): void {
  const pins = queryClient.getQueryData<Array<PinnedItem>>(pinQueryKeys.list());

  if (!pins?.some((pin) => pin.itemId === itemId)) return;
  writeLiveData(
    queryClient,
    pinQueryKeys.list(),
    pins.flatMap((pin) => {
      if (pin.itemId !== itemId) return [pin];
      const next = update(pin);

      return next ? [next] : [];
    }),
  );
}
