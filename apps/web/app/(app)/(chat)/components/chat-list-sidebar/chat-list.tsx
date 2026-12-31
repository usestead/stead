"use client";

import * as React from "react";

import {
  type ChatResponse,
  useChatsQuery,
  useOpenChat,
} from "@/lib/services/chat/queries";
import { isUnseenChat } from "@/lib/services/chat/unseen-chats";
import { selectPinnedChatMap, usePins } from "@/lib/services/pins/queries";
import { useProjects } from "@/lib/services/project/queries";
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
} from "@workspace/ui/components/sidebar";
import { usePathname } from "next/navigation";

import {
  chatListFilters,
  type ChatListShow,
  ListViewChip,
  pinnedChatsFilters,
  useChatListShow,
  withOpenItem,
} from "../chat-list-view";
import {
  ChatTimeGroups,
  PinnedChatGroup,
} from "../transcript/chat-time-groups";
import { SidebarRowSkeletons } from "../sidebar-row-skeletons";
import { CreateProjectForChatDialog } from "./project-dialogs";

/** The rows a view keeps of a loaded list. The open Chat stays listed after its
 *  visit clears its mark, so the row does not vanish under the owner. */
function rowsOfView(
  show: ChatListShow,
  chats: Array<ChatResponse>,
  openChatId: string | undefined,
): Array<ChatResponse> {
  return show === "unseen"
    ? chats.filter((chat) => chat.id === openChatId || isUnseenChat(chat))
    : chats;
}

/** The rows of the Pinned section and of the list below it. */
function useListedChats(show: ChatListShow, openChatId: string | undefined) {
  const { data: pinnedData, isLoading: pinnedLoading } =
    useChatsQuery(pinnedChatsFilters());

  const { data, isLoading: listLoading } = useChatsQuery(
    // Unseen narrows the lists that Active already loads.
    chatListFilters(show === "unseen" ? "active" : show),
  );

  const openChat = useOpenChat(openChatId);

  const pinnedChats = React.useMemo(
    () =>
      show === "archived"
        ? []
        : rowsOfView(show, pinnedData?.pages.flat() ?? [], openChatId),
    [openChatId, pinnedData, show],
  );

  const allChats = React.useMemo(
    () =>
      withOpenItem(
        rowsOfView(show, data?.pages.flat() ?? [], openChatId),
        openChat,
        pinnedChats,
      ),
    [data, openChat, openChatId, pinnedChats, show],
  );

  return { pinnedChats, allChats, pinnedLoading, listLoading };
}

function useChatListData() {
  const pathname = usePathname();

  const routeChatId = pathname.startsWith("/chat/")
    ? pathname.split("/")[2]
    : undefined;

  const { show } = useChatListShow();
  const { pinnedLoading, ...listed } = useListedChats(show, routeChatId);
  const { data: projects } = useProjects();
  const { data: pins } = usePins();
  const allProjects = React.useMemo(() => projects ?? [], [projects]);

  const pinnedAtByChatId = React.useMemo(
    () => selectPinnedChatMap(pins),
    [pins],
  );

  return {
    ...listed,
    show,
    routeChatId,
    allProjects,
    pinnedAtByChatId,
    // Pinned gates the first paint; a view switch reloads only the list.
    isLoading: pinnedLoading,
  };
}

function ChatListLoadingState() {
  return (
    <SidebarGroup>
      <SidebarGroupLabel>Today</SidebarGroupLabel>
      <SidebarGroupContent>
        <SidebarRowSkeletons />
      </SidebarGroupContent>
    </SidebarGroup>
  );
}

const EMPTY_TEXT: Record<ChatListShow, string> = {
  active: "Your conversations will appear here once you start chatting!",
  unseen: "No unseen chats. New replies and failed runs appear here.",
  archived: "No archived chats.",
  all: "Your conversations will appear here once you start chatting!",
};

function ChatListEmptyState({ show }: { show: ChatListShow }) {
  return (
    <SidebarGroup>
      <SidebarGroupContent>
        <div className="px-2 text-muted-foreground w-full flex flex-row justify-center items-center text-sm gap-2">
          {EMPTY_TEXT[show]}
        </div>
      </SidebarGroupContent>
    </SidebarGroup>
  );
}

function ChatListBody() {
  const list = useChatListData();

  const [newProjectChatId, setNewProjectChatId] = React.useState<string | null>(
    null,
  );

  if (list.isLoading) return <ChatListLoadingState />;

  if (
    !list.listLoading &&
    list.allChats.length === 0 &&
    list.pinnedChats.length === 0
  )
    return <ChatListEmptyState show={list.show} />;

  const rowProps = {
    selectedChatId: list.routeChatId,
    projects: list.allProjects,
    onRequestNewProject: setNewProjectChatId,
    pinnedAtByChatId: list.pinnedAtByChatId,
    // Rail and sheet both render on the sidebar surface.
    surfaceClassName: "bg-sidebar",
  };

  return (
    <>
      <PinnedChatGroup chats={list.pinnedChats} {...rowProps} />
      {list.listLoading ? (
        <ChatListLoadingState />
      ) : (
        <ChatTimeGroups chats={list.allChats} {...rowProps} />
      )}
      <CreateProjectForChatDialog
        chatId={newProjectChatId}
        onClose={() => setNewProjectChatId(null)}
      />
    </>
  );
}

// Chat list splits into two server-driven categories (design D4/D5):
//   1. Pinned section — ?pinned=only&archived=with (includes archived pinned)
//   2. The view's list — Active, Archived, or All (see chatListFilters)
// This retires bug #204 by construction: Pinned is a discrete rendered
// section above the time-grouped list, never interleaved.
export function ChatList() {
  const view = useChatListShow();

  return (
    <>
      <ListViewChip {...view} />
      <ChatListBody />
    </>
  );
}
