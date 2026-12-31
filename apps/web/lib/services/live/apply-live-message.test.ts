import { describe, expect, it, vi } from "vitest";
import {
  QueryClient,
  QueryObserver,
  type InfiniteData,
} from "@tanstack/react-query";

import type {
  ChatListItemResponse,
  MachineResponse,
  ProjectResponse,
} from "../../api/live-generated/live-protocol";
import { activeRunsQueryKeys } from "../chat/active-runs";
import { chatQueryKeys, type ChatResponse } from "../chat/queries";
import type { ChatSearchResult } from "../chat/search";
import type {
  ChatDeliveriesResponse,
  SubagentsResponse,
} from "../../api/generated/models";
import { chatLinksQueryKeys } from "../chat-links/queries";
import { chatJobsQueryKeys } from "../jobs/queries";
import { machinesQueryKeys } from "../machines/queries";
import { pinQueryKeys } from "../pins/queries";
import type { PinnedItem } from "../pins/types";
import { projectQueryKeys } from "../project/queries";
import { subagentsQueryKeys } from "../subagents/queries";
import {
  applyLiveMessage,
  matchesListFilters,
  placeRecord,
  refreshSubagentLists,
} from "./apply-live-message";

const ID = {
  a: "11111111-1111-4111-8111-111111111111",
  b: "22222222-2222-4222-8222-222222222222",
  c: "33333333-3333-4333-8333-333333333333",
  project: "44444444-4444-4444-8444-444444444444",
};

function chat(
  id: string,
  updatedAt: string,
  overrides: Partial<ChatListItemResponse> = {},
): ChatListItemResponse {
  return {
    workspaceGeneration: 0,
    spawnedByChatId: null,
    id,
    ownerUserId: "user-a",
    title: `Chat ${id.slice(0, 1)}`,
    visibility: "private",
    createdAt: "2026-10-01T00:00:00.000Z",
    updatedAt,
    archivedAt: null,
    projectId: null,
    workspace: { root: null, pin: null },
    modelSelection: null,
    lastMessage: "hi",
    runningJobs: 0,
    ...overrides,
  };
}

function project(overrides: Partial<ProjectResponse> = {}): ProjectResponse {
  return {
    id: ID.project,
    ownerUserId: "user-a",
    name: "Project",
    description: null,
    createdAt: "2026-10-01T00:00:00.000Z",
    updatedAt: "2026-10-02T00:00:00.000Z",
    archivedAt: null,
    defaultExecutorId: null,
    instructions: null,
    ...overrides,
  };
}

const pages = (...items: Array<ChatResponse>) => ({
  pages: [items],
  pageParams: [undefined],
});

function ids(client: QueryClient, key: ReadonlyArray<unknown>) {
  return client
    .getQueryData<InfiniteData<Array<ChatResponse>>>(key)
    ?.pages.flat()
    .map((item) => item.id);
}

const pin = (itemId: string, title: string): PinnedItem => ({
  itemType: "chat",
  itemId,
  pinnedAt: "2026-10-01T00:00:00.000Z",
  item: { id: itemId, title, archivedAt: null },
});

function machine(
  name: string,
  status: MachineResponse["status"] = "online",
): MachineResponse {
  return {
    name,
    status,
    lastSeenAt: "2026-10-19T09:12:04.118Z",
    failureReason: null,
    hubProtocolVersion: 1,
    daemonProtocolVersion: 1,
    daemonVersion: "0.4.0",
    facts: null,
    factsCapturedAt: null,
    directoryRoots: ["/srv/projects"],
  };
}

describe("matchesListFilters", () => {
  const active = { id: ID.a, archivedAt: null };
  const archived = { id: ID.a, archivedAt: "2026-10-03T00:00:00.000Z" };

  it("applies the archive filter", () => {
    expect(matchesListFilters(active, {}, undefined)).toBe(true);
    expect(matchesListFilters(archived, {}, undefined)).toBe(false);
    expect(matchesListFilters(archived, { archived: "only" }, undefined)).toBe(
      true,
    );
    expect(matchesListFilters(active, { archived: "only" }, undefined)).toBe(
      false,
    );
    expect(matchesListFilters(archived, { archived: "with" }, undefined)).toBe(
      true,
    );
  });

  it("applies the pin filter, or reports unknown without pin state", () => {
    const pinned = new Set([ID.a]);
    expect(matchesListFilters(active, { pinned: "only" }, pinned)).toBe(true);
    expect(matchesListFilters(active, { pinned: "exclude" }, pinned)).toBe(
      false,
    );
    expect(matchesListFilters(active, { pinned: "exclude" }, new Set())).toBe(
      true,
    );
    expect(matchesListFilters(active, { pinned: "with" }, undefined)).toBe(
      true,
    );
    expect(matchesListFilters(active, { pinned: "only" }, undefined)).toBe(
      "unknown",
    );
  });
});

describe("placeRecord", () => {
  const older = chat(ID.b, "2026-10-02T00:00:00.000Z");
  const oldest = chat(ID.c, "2026-10-01T00:00:00.000Z");

  it("inserts or moves a record into updatedAt order", () => {
    const fresh = chat(ID.a, "2026-10-05T00:00:00.000Z");
    expect(placeRecord([older, oldest], fresh, true, true)).toEqual([
      fresh,
      older,
      oldest,
    ]);
    const middle = chat(ID.a, "2026-10-01T12:00:00.000Z");
    expect(placeRecord([older, oldest], middle, true, true)).toEqual([
      older,
      middle,
      oldest,
    ]);
    const last = chat(ID.a, "2026-09-01T00:00:00.000Z");
    expect(placeRecord([older, oldest], last, true, true)).toEqual([
      older,
      oldest,
      last,
    ]);
  });

  it("replaces in place when unsorted, prepends when new, and removes non-members", () => {
    const renamed = { ...older, title: "Renamed" };
    expect(placeRecord([oldest, older], renamed, true, false)).toEqual([
      oldest,
      renamed,
    ]);
    const fresh = chat(ID.a, "2026-09-01T00:00:00.000Z");
    expect(placeRecord([oldest], fresh, true, false)).toEqual([fresh, oldest]);
    expect(placeRecord([oldest, older], older, false, true)).toEqual([oldest]);
  });
});

describe("applyLiveMessage", () => {
  function seeded() {
    const client = new QueryClient();
    client.setQueryData(
      chatQueryKeys.infinite(),
      pages(
        chat(ID.b, "2026-10-02T00:00:00.000Z"),
        chat(ID.a, "2026-10-01T00:00:00.000Z"),
      ),
    );
    client.setQueryData(chatQueryKeys.infinite({ archived: "only" }), pages());
    client.setQueryData(
      chatQueryKeys.infinite({ projectId: ID.project }),
      pages(),
    );

    return client;
  }

  it("updates a chat in place, re-sorts, and refreshes detail, search, and pin cards", async () => {
    const client = seeded();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    client.setQueryData(pinQueryKeys.list(), [pin(ID.a, "Chat 1")]);
    client.setQueryData<Array<ChatSearchResult>>(
      chatQueryKeys.search({ q: "chat" }),
      [
        {
          id: ID.a,
          title: "Chat 1",
          snippet: null,
          updatedAt: "2026-10-01T00:00:00.000Z",
        },
      ],
    );

    const updated = chat(ID.a, "2026-10-05T00:00:00.000Z", {
      title: "Renamed",
    });

    applyLiveMessage(client, { type: "chat.upserted", chat: updated });
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: chatJobsQueryKeys.chat(ID.a),
      exact: true,
    });
    await vi.waitFor(() => {
      expect(invalidate).toHaveBeenCalledWith({
        queryKey: chatLinksQueryKeys.chat(ID.a),
        exact: true,
      });
    });

    expect(ids(client, chatQueryKeys.infinite())).toEqual([ID.a, ID.b]);
    expect(
      client.getQueryData<InfiniteData<Array<ChatResponse>>>(
        chatQueryKeys.infinite(),
      )?.pages[0]?.[0]?.title,
    ).toBe("Renamed");
    const { lastMessage: _omit, ...detail } = updated;
    expect(client.getQueryData(chatQueryKeys.detail(ID.a))).toEqual(detail);
    expect(
      client.getQueryData<Array<ChatSearchResult>>(
        chatQueryKeys.search({ q: "chat" }),
      )?.[0]?.title,
    ).toBe("Renamed");
    expect(
      client.getQueryData<Array<PinnedItem>>(pinQueryKeys.list())?.[0]?.item,
    ).toMatchObject({ title: "Renamed" });
    expect(ids(client, chatQueryKeys.infinite({ archived: "only" }))).toEqual(
      [],
    );
  });

  it("keeps a chat update that arrives while a list or detail read that started before it is in flight", async () => {
    const client = seeded();
    // The database row, and the reads in flight: each read takes its snapshot
    // when it starts and answers only when released.
    let title = "Chat 1";
    const pending: Array<() => void> = [];

    function read<T>(snapshot: () => T): () => Promise<T> {
      return () => {
        const value = snapshot();

        return new Promise<T>((resolve) => pending.push(() => resolve(value)));
      };
    }

    const reads = Promise.all([
      client.prefetchInfiniteQuery({
        queryKey: chatQueryKeys.infinite(),
        queryFn: read(() => [
          chat(ID.b, "2026-10-02T00:00:00.000Z"),
          chat(ID.a, "2026-10-01T00:00:00.000Z", { title }),
        ]),
        initialPageParam: undefined,
        getNextPageParam: () => undefined,
      }),
      client.prefetchQuery({
        queryKey: chatQueryKeys.detail(ID.a),
        queryFn: read(() => ({ id: ID.a, title })),
      }),
    ]);

    // The open Chat page reads the detail from a list once the Chat is in one,
    // so its detail observer is disabled while the read is in flight.
    const unsubscribe = new QueryObserver(client, {
      queryKey: chatQueryKeys.detail(ID.a),
      enabled: false,
    }).subscribe(() => undefined);

    // The rename commits after both reads took their snapshots, and its live
    // message arrives before either read answers.
    title = "Renamed";
    applyLiveMessage(client, {
      type: "chat.upserted",
      chat: chat(ID.a, "2026-10-01T00:00:00.000Z", { title }),
    });

    for (let round = 0; round < 5; round += 1) {
      pending.splice(0).forEach((release) => release());
      await new Promise((resolve) => setTimeout(resolve, 0));
    }

    await reads;
    unsubscribe();

    expect(
      client
        .getQueryData<InfiniteData<Array<ChatResponse>>>(
          chatQueryKeys.infinite(),
        )
        ?.pages[0]?.find((item) => item.id === ID.a)?.title,
    ).toBe("Renamed");
    expect(
      client.getQueryData<ChatResponse>(chatQueryKeys.detail(ID.a))?.title,
    ).toBe("Renamed");
  });

  it("inserts a new chat only into the lists whose filters it matches", () => {
    const client = seeded();

    const fresh = chat(ID.c, "2026-10-06T00:00:00.000Z", {
      projectId: ID.project,
    });

    applyLiveMessage(client, { type: "chat.upserted", chat: fresh });

    expect(ids(client, chatQueryKeys.infinite())).toEqual([ID.c, ID.b, ID.a]);
    expect(
      ids(client, chatQueryKeys.infinite({ projectId: ID.project })),
    ).toEqual([ID.c]);
    expect(ids(client, chatQueryKeys.infinite({ archived: "only" }))).toEqual(
      [],
    );
  });

  it("keeps a subagent out of each list until its creator is deleted", () => {
    const client = seeded();
    const at = "2026-10-06T00:00:00.000Z";

    applyLiveMessage(client, {
      type: "chat.upserted",
      chat: chat(ID.c, at, { spawnedByChatId: ID.a }),
    });
    expect(ids(client, chatQueryKeys.infinite())).toEqual([ID.b, ID.a]);
    // Its own page stays live.
    expect(client.getQueryData(chatQueryKeys.detail(ID.c))).toMatchObject({
      spawnedByChatId: ID.a,
    });

    applyLiveMessage(client, {
      type: "chat.upserted",
      chat: chat(ID.c, at),
    });
    expect(ids(client, chatQueryKeys.infinite())).toEqual([ID.c, ID.b, ID.a]);
  });

  it("refreshes the subagents of the creator only", async () => {
    const client = seeded();
    const creator = subagentsQueryKeys.chat(ID.a);
    const other = subagentsQueryKeys.chat(ID.b);

    const seed = () => {
      client.setQueryData<SubagentsResponse>(creator, {
        items: [
          {
            chatId: ID.c,
            title: "Check hosts",
            runStatus: "running_model",
            createdAt: "2026-10-06T00:00:00.000Z",
          },
        ],
      });
      client.setQueryData<SubagentsResponse>(other, { items: [] });
    };

    const invalidated = () =>
      [creator, other].map(
        (queryKey) => client.getQueryState(queryKey)?.isInvalidated,
      );

    // A Run of the subagent, then a change of the subagent itself.
    seed();
    refreshSubagentLists(client, ID.c);
    await vi.waitFor(() => expect(invalidated()).toEqual([true, false]));

    seed();
    applyLiveMessage(client, {
      type: "chat.upserted",
      chat: chat(ID.c, "2026-10-06T00:00:00.000Z", { spawnedByChatId: ID.a }),
    });
    await vi.waitFor(() => expect(invalidated()).toEqual([true, false]));

    seed();
    applyLiveMessage(client, { type: "chat.deleted", chatId: ID.c });
    await vi.waitFor(() => expect(invalidated()).toEqual([true, false]));

    // A Run of any other Chat reads nothing again.
    seed();
    refreshSubagentLists(client, ID.b);
    await Promise.resolve();
    expect(invalidated()).toEqual([false, false]);
  });

  it("reads a first subagent list again when a Run changes during it", async () => {
    const client = seeded();

    const list = (
      runStatus: SubagentsResponse["items"][number]["runStatus"],
    ): SubagentsResponse => ({
      items: [
        {
          chatId: ID.c,
          title: "Check hosts",
          runStatus,
          createdAt: "2026-10-06T00:00:00.000Z",
        },
      ],
    });

    const queryFn = vi
      .fn<() => Promise<SubagentsResponse>>()
      // The first read never answers in time; its state is from before the change.
      .mockReturnValueOnce(new Promise(() => {}))
      .mockResolvedValue(list("awaiting_quota"));

    const observer = new QueryObserver(client, {
      queryKey: subagentsQueryKeys.chat(ID.a),
      queryFn,
    });

    const stop = observer.subscribe(() => {});

    refreshSubagentLists(client, ID.c);

    await vi.waitFor(() =>
      expect(observer.getCurrentResult().data).toEqual(list("awaiting_quota")),
    );
    expect(queryFn).toHaveBeenCalledTimes(2);
    stop();
  });

  it("moves an archived chat out of the default list and into the archive", () => {
    const client = seeded();
    applyLiveMessage(client, {
      type: "chat.upserted",
      chat: chat(ID.a, "2026-10-01T00:00:00.000Z", {
        archivedAt: "2026-10-07T00:00:00.000Z",
      }),
    });

    expect(ids(client, chatQueryKeys.infinite())).toEqual([ID.b]);
    expect(ids(client, chatQueryKeys.infinite({ archived: "only" }))).toEqual([
      ID.a,
    ]);
  });

  it("refetches a pin-filtered list it cannot place without pin state", () => {
    const client = seeded();
    const pinnedKey = chatQueryKeys.infinite({ pinned: "only" });
    client.setQueryData(pinnedKey, pages());
    const invalidate = vi.spyOn(client, "invalidateQueries");

    applyLiveMessage(client, {
      type: "chat.upserted",
      chat: chat(ID.c, "2026-10-06T00:00:00.000Z"),
    });

    expect(invalidate).toHaveBeenCalledWith({
      queryKey: pinnedKey,
      exact: true,
    });
  });

  it("places a chat in pin-filtered lists from the cached pin state, keeping pin order", () => {
    const client = seeded();
    client.setQueryData(pinQueryKeys.list(), [pin(ID.a, "Chat 1")]);
    const pinnedKey = chatQueryKeys.infinite({ pinned: "only" });
    const unpinnedKey = chatQueryKeys.infinite({ pinned: "exclude" });
    client.setQueryData(
      pinnedKey,
      pages(chat(ID.a, "2026-10-01T00:00:00.000Z")),
    );
    client.setQueryData(
      unpinnedKey,
      pages(chat(ID.b, "2026-10-02T00:00:00.000Z")),
    );

    applyLiveMessage(client, {
      type: "chat.upserted",
      chat: chat(ID.a, "2026-10-09T00:00:00.000Z", { title: "Pinned" }),
    });

    expect(ids(client, pinnedKey)).toEqual([ID.a]);
    expect(ids(client, unpinnedKey)).toEqual([ID.b]);
  });

  it("removes a deleted chat from every cache", () => {
    const client = seeded();
    client.setQueryData(chatQueryKeys.detail(ID.a), { id: ID.a });
    client.setQueryData(pinQueryKeys.list(), [
      pin(ID.a, "Chat 1"),
      pin(ID.b, "Chat 2"),
    ]);
    client.setQueryData<Array<ChatSearchResult>>(
      chatQueryKeys.search({ q: "chat" }),
      [{ id: ID.a, title: "x", snippet: null, updatedAt: "2026-10-01" }],
    );

    applyLiveMessage(client, { type: "chat.deleted", chatId: ID.a });

    expect(ids(client, chatQueryKeys.infinite())).toEqual([ID.b]);
    expect(client.getQueryData(chatQueryKeys.detail(ID.a))).toBeUndefined();
    expect(
      client
        .getQueryData<Array<PinnedItem>>(pinQueryKeys.list())
        ?.map((p) => p.itemId),
    ).toEqual([ID.b]);
    expect(client.getQueryData(chatQueryKeys.search({ q: "chat" }))).toEqual(
      [],
    );
  });

  it("empties the cached pending list of a deleted Chat only", () => {
    const client = new QueryClient();
    const paused = { items: [item], paused: true };
    client.setQueryData(chatQueryKeys.deliveries(ID.a), paused);
    client.setQueryData(chatQueryKeys.deliveries(ID.b), paused);

    applyLiveMessage(client, { type: "chat.deleted", chatId: ID.a });
    applyLiveMessage(client, { type: "chat.deleted", chatId: ID.c });

    expect(client.getQueryData(chatQueryKeys.deliveries(ID.a))).toEqual({
      items: [],
      paused: false,
    });
    expect(client.getQueryData(chatQueryKeys.deliveries(ID.b))).toEqual(paused);
    expect(client.getQueryData(chatQueryKeys.deliveries(ID.c))).toBeUndefined();
  });

  it("updates, archives, and deletes projects in their lists", () => {
    const client = new QueryClient();
    client.setQueryData(projectQueryKeys.filtered(), [project()]);
    client.setQueryData(projectQueryKeys.filtered({ archived: "only" }), []);
    client.setQueryData(pinQueryKeys.list(), [
      {
        itemType: "project",
        itemId: ID.project,
        pinnedAt: "2026-10-01T00:00:00.000Z",
        item: { id: ID.project, name: "Project", archivedAt: null },
      },
    ]);
    const invalidate = vi.spyOn(client, "invalidateQueries");

    applyLiveMessage(client, {
      type: "project.upserted",
      project: project({ name: "Renamed" }),
    });
    expect(
      client.getQueryData<Array<ProjectResponse>>(
        projectQueryKeys.filtered(),
      )?.[0]?.name,
    ).toBe("Renamed");
    expect(
      client.getQueryData<Array<PinnedItem>>(pinQueryKeys.list())?.[0]?.item,
    ).toMatchObject({ name: "Renamed" });

    applyLiveMessage(client, {
      type: "project.upserted",
      project: project({ archivedAt: "2026-10-08T00:00:00.000Z" }),
    });
    expect(client.getQueryData(projectQueryKeys.filtered())).toEqual([]);
    expect(
      client.getQueryData<Array<ProjectResponse>>(
        projectQueryKeys.filtered({ archived: "only" }),
      ),
    ).toHaveLength(1);

    applyLiveMessage(client, {
      type: "project.deleted",
      projectId: ID.project,
    });
    expect(
      client.getQueryData(projectQueryKeys.filtered({ archived: "only" })),
    ).toEqual([]);
    expect(client.getQueryData(pinQueryKeys.list())).toEqual([]);
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: chatQueryKeys.lists(),
    });
  });

  it("replaces the pin list and refetches only pin-filtered lists", () => {
    const client = seeded();
    const pinnedKey = chatQueryKeys.infinite({ pinned: "only" });
    client.setQueryData(pinnedKey, pages());
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const items = [pin(ID.b, "Chat 2")];

    applyLiveMessage(client, { type: "pins.replaced", items });

    expect(client.getQueryData(pinQueryKeys.list())).toEqual(items);

    const refetched = invalidate.mock.calls.flatMap(([filters]) =>
      client
        .getQueryCache()
        .findAll(filters)
        .map((query) => JSON.stringify(query.queryKey)),
    );

    expect(refetched).toEqual([JSON.stringify(pinnedKey)]);
  });

  const item = {
    id: ID.b,
    chatId: ID.a,
    producer: "owner" as const,
    mode: "queue" as const,
    command: null,
    state: "pending" as const,
    parts: [{ type: "text", text: "later" }],
    selector: "system:openai:model-one",
    permissionMode: "default" as const,
    createdAt: "2026-10-01T00:00:00.000Z",
  };

  it("replaces the pending items and the pause of the Chat a chat.deliveries message names", () => {
    const client = new QueryClient();

    client.setQueryData(chatQueryKeys.deliveries(ID.a), {
      items: [],
      paused: false,
    });
    client.setQueryData(chatQueryKeys.deliveries(ID.c), {
      items: [],
      paused: false,
    });

    applyLiveMessage(client, {
      type: "chat.deliveries",
      chatId: ID.a,
      items: [item],
      paused: true,
    });

    expect(
      client.getQueryData<ChatDeliveriesResponse>(
        chatQueryKeys.deliveries(ID.a),
      ),
    ).toEqual({ items: [item], paused: true });
    expect(
      client.getQueryData<ChatDeliveriesResponse>(
        chatQueryKeys.deliveries(ID.c),
      ),
    ).toEqual({ items: [], paused: false });
  });

  it("keeps a chat.deliveries message that arrives while a read that started before it is in flight", async () => {
    const client = new QueryClient();
    // The stored pending items, and the read in flight: it takes its snapshot
    // when it starts and answers only when released.
    let items: ChatDeliveriesResponse["items"] = [];
    const pending: Array<() => void> = [];

    const read = client.prefetchQuery({
      queryKey: chatQueryKeys.deliveries(ID.a),
      queryFn: () => {
        const value = { items, paused: false };

        return new Promise<ChatDeliveriesResponse>((resolve) =>
          pending.push(() => resolve(value)),
        );
      },
    });

    // The item is stored after the read took its snapshot, and its live
    // message arrives before the read answers.
    items = [item];
    applyLiveMessage(client, {
      type: "chat.deliveries",
      chatId: ID.a,
      items,
      paused: false,
    });

    for (let round = 0; round < 5; round += 1) {
      pending.splice(0).forEach((release) => release());
      await new Promise((resolve) => setTimeout(resolve, 0));
    }

    await read;

    expect(
      client.getQueryData<ChatDeliveriesResponse>(
        chatQueryKeys.deliveries(ID.a),
      ),
    ).toEqual({ items: [item], paused: false });
  });

  it("replaces a Machine in place, appends a new one, and leaves an unfetched list alone", () => {
    const client = new QueryClient();
    const unfetched = new QueryClient();

    applyLiveMessage(unfetched, {
      type: "machine.upserted",
      machine: machine("devl"),
    });
    expect(unfetched.getQueryData(machinesQueryKeys.list())).toBeUndefined();

    client.setQueryData(machinesQueryKeys.list(), [
      machine("devl"),
      machine("staging", "offline"),
    ]);
    applyLiveMessage(client, {
      type: "machine.upserted",
      machine: { ...machine("devl", "offline"), lastSeenAt: null },
    });
    applyLiveMessage(client, {
      type: "machine.upserted",
      machine: machine("box"),
    });

    const names = client
      .getQueryData<Array<MachineResponse>>(machinesQueryKeys.list())
      ?.map((current) => current.name);

    expect(names).toEqual(["devl", "staging", "box"]);
    expect(
      client.getQueryData<Array<MachineResponse>>(machinesQueryKeys.list())?.[0]
        ?.status,
    ).toBe("offline");

    applyLiveMessage(client, { type: "machine.deleted", name: "staging" });
    expect(
      client
        .getQueryData<Array<MachineResponse>>(machinesQueryKeys.list())
        ?.map((current) => current.name),
    ).toEqual(["devl", "box"]);
  });

  it("refetches owner lists and jobs on resync and ignores run messages", async () => {
    const client = new QueryClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");

    applyLiveMessage(client, {
      type: "run.progress",
      runId: ID.a,
      chatId: ID.b,
      phase: "tool",
      step: 1,
    });
    expect(invalidate).not.toHaveBeenCalled();

    applyLiveMessage(client, { type: "resync" });
    expect(invalidate.mock.calls.map(([f]) => f?.queryKey)).toEqual([
      chatQueryKeys.all,
      chatJobsQueryKeys.all,
      machinesQueryKeys.list(),
      pinQueryKeys.list(),
      projectQueryKeys.lists(),
      activeRunsQueryKeys.all,
    ]);
    await vi.waitFor(() => {
      expect(invalidate).toHaveBeenCalledWith({
        queryKey: chatLinksQueryKeys.all,
      });
    });
  });

  it("reads the links again when a Chat changes during their first read", async () => {
    const client = new QueryClient();
    const reads: Array<string> = [];
    let release: (value: Array<string>) => void = () => {};

    const observer = new QueryObserver(client, {
      queryKey: chatLinksQueryKeys.chat(ID.a),
      queryFn: () => {
        reads.push("read");

        return reads.length === 1
          ? new Promise<Array<string>>((resolve) => {
              release = resolve;
            })
          : Promise.resolve(["after"]);
      },
    });

    const unsubscribe = observer.subscribe(() => {});

    applyLiveMessage(client, {
      type: "chat.upserted",
      chat: chat(ID.a, "2026-10-05T00:00:00.000Z"),
    });
    release(["before"]);

    await vi.waitFor(() => {
      expect(client.getQueryData(chatLinksQueryKeys.chat(ID.a))).toEqual([
        "after",
      ]);
    });
    expect(reads).toHaveLength(2);
    unsubscribe();
  });
});
