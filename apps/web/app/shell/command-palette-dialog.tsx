"use client";

import { useCallback, useState } from "react";

import type { Route } from "next";
import { useRouter } from "next/navigation";
import {
  CircleAlertIcon,
  KeyboardIcon,
  LoaderCircleIcon,
  MessageSquareDotIcon,
  MessageSquareTextIcon,
  SettingsIcon,
  SquarePenIcon,
  XIcon,
} from "lucide-react";

import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
  defaultFilter,
} from "@workspace/ui/components/command";
import { Button } from "@workspace/ui/components/button";
import { Kbd } from "@workspace/ui/components/kbd";

import { useChatsQuery, type ChatResponse } from "@/lib/services/chat/queries";
import {
  MIN_SEARCH_LENGTH,
  useChatSearchQuery,
  type ChatSearchResult,
} from "@/lib/services/chat/search";
import { useDebouncedValue } from "@/lib/hooks/use-debounced-value";
import { requestNewChat } from "@/lib/new-chat";
import { useShortcutHint } from "@/lib/shortcuts/shortcuts-context";

import { useNextUnseenChat } from "./use-next-unseen-chat";

// Placeholder for untitled chats (title === null, generation pending or a
// content-only match) — matches the label used by the chat list itself.
const UNTITLED_CHAT_LABEL = "New chat";

// Marks a CommandItem `value` as belonging to the server search-results
// group, so `passThroughServerResultsFilter` below can recognize it. Only
// this component ever constructs a value with this prefix (never derived
// from user input), so the check can't collide with real content.
const SEARCH_RESULT_VALUE_PREFIX = "search-result ";
const FAILED_SEARCH_VALUE = `${SEARCH_RESULT_VALUE_PREFIX}search failed`;
const RECENT_CHAT_VALUE_PREFIX = "chat ";

const searchResultValue = ({ id }: ChatSearchResult) =>
  `${SEARCH_RESULT_VALUE_PREFIX}${id}`;

const recentChatValue = ({ id, title }: ChatResponse) =>
  `${RECENT_CHAT_VALUE_PREFIX}${title ?? UNTITLED_CHAT_LABEL} ${id}`;

/** A row's value without the title of a recent chat, which can change while the
 *  row is listed. */
const rowIdentity = (value: string) =>
  value.startsWith(RECENT_CHAT_VALUE_PREFIX)
    ? `${RECENT_CHAT_VALUE_PREFIX}${value.slice(value.lastIndexOf(" ") + 1)}`
    : value;

// cmdk re-scores and re-sorts every item against the raw query using its own
// fuzzy subsequence match over each item's `value`. That's correct for the
// static Actions and the client-only recent-chats list, but wrong for server
// search results: the api already matched (and ordered) them — including
// matches purely in message CONTENT, which isn't part of the item's
// `title`/`snippet` text. cmdk's fuzzy filter scores those exactly 0 (no
// subsequence match at all) and hides them, even though the server found
// them correctly (#171). A constant, non-zero score for every server-result
// item makes cmdk's filter a no-op pass-through for that group — never
// hidden, and never reordered relative to each other (Array.prototype.sort
// is stable, so equal scores preserve the server's original order) — while
// every other item still goes through cmdk's normal fuzzy filter.
function passThroughServerResultsFilter(
  value: string,
  search: string,
  keywords?: Array<string>,
): number {
  if (value.startsWith(SEARCH_RESULT_VALUE_PREFIX)) return 1;

  return defaultFilter(value, search, keywords);
}

/**
 * The highlighted row, for cmdk's controlled `value`. cmdk highlights the first
 * row when a row mounts and the value is empty, but when several rows leave at
 * once it can keep the value of one that is gone, and Enter then does nothing.
 * So the value of a chat row that is no longer listed counts as empty, and one
 * whose title changed gets its new value.
 */
function useHighlightedRow(open: boolean, chatRows: Array<string>) {
  const [value, onValueChange] = useState("");

  // The dialog stays mounted, and each opening starts at the first row.
  if (!open && value !== "") onValueChange("");

  const isChatRow =
    value.startsWith(SEARCH_RESULT_VALUE_PREFIX) ||
    value.startsWith(RECENT_CHAT_VALUE_PREFIX);

  return {
    value: isChatRow
      ? (chatRows.find((row) => rowIdentity(row) === rowIdentity(value)) ?? "")
      : value,
    onValueChange,
  };
}

/** What the list shows for `query`: the chats, the state of their search and the
 *  highlighted row. */
function useListedRows(open: boolean, query: string) {
  // The dialog stays mounted after a close, so both queries stop with it: a
  // closed palette must not refetch on every chat-list invalidation. Opening
  // always refetches (stale time 0): a live write to the kept list marks it
  // fresh, although it may lack chats created while the connection was down.
  const { data: chatsData } = useChatsQuery(undefined, open, 0);
  const chats = chatsData?.pages.flat() ?? [];

  // Controlled input drives both the debounced content search and the server-
  // result item values. Hooks run every render (Rules of Hooks); the query self-
  // gates the fetch (enabled >= MIN). The mode flag uses the DEBOUNCED value so
  // crossing MIN doesn't flash an empty "search" state for the debounce window.
  const debounced = useDebouncedValue(query, 300);

  const {
    data: searchResults,
    isFetching: isSearching,
    isError: searchFailed,
    refetch: retrySearch,
  } = useChatSearchQuery(debounced, open);

  const searching = debounced.trim().length >= MIN_SEARCH_LENGTH;
  // `query` has moved on but the 300ms debounce timer hasn't caught up yet —
  // `searchResults` still answers the PREVIOUS debounced term. Now that
  // server-result items bypass cmdk's own filter (see
  // passThroughServerResultsFilter), that filter can no longer be relied on
  // to hide these mid-debounce stale results, so gate the loading state on
  // this explicitly instead.
  const resultsStale = query !== debounced;

  // What the list shows. A failed refresh keeps the earlier results of the same
  // term; a search that failed without any falls back to the recent chats.
  const results = searching && !resultsStale ? searchResults : undefined;
  const failed = searching && !resultsStale && searchFailed;
  const recentChats = !searching || (failed && !results?.length) ? chats : [];

  const highlightedRow = useHighlightedRow(open, [
    ...(failed && !isSearching ? [FAILED_SEARCH_VALUE] : []),
    ...(results ?? []).map(searchResultValue),
    ...recentChats.map(recentChatValue),
  ]);

  return {
    recentChats,
    results,
    isSearching,
    // Set only while the search has failed.
    retryFailedSearch: searchFailed ? () => void retrySearch() : undefined,
    searching,
    resultsStale,
    highlightedRow,
  };
}

/** The close-then-act navigation helper. Open/close and the ⌘K listener live
 *  with the provider (`command-palette.tsx`), which is in every page's first
 *  chunk; this file is not. */
function useCloseThenRun(setOpen: (open: boolean) => void) {
  // Close FIRST, then act — so navigation doesn't leave the dialog's focus
  // trap / scroll lock behind. The action itself is deferred past the
  // dialog's own close animation (duration-200): running router.push() in
  // the SAME tick as setOpen(false) let the two transitions interleave —
  // Radix's Content stays mounted mid fade-out while the destination route
  // was already rendering underneath, so the palette visibly flickered back
  // in for a moment before settling. Waiting out the animation avoids that
  // without reintroducing the lingering focus-trap/scroll-lock this
  // close-before-navigate ordering was chosen to avoid in the first place.
  return useCallback(
    (fn: () => void) => {
      setOpen(false);
      setTimeout(fn, 200);
    },
    [setOpen],
  );
}

function CommandPaletteSearchInput({
  query,
  onQueryChange,
}: {
  query: string;
  onQueryChange: (query: string) => void;
}) {
  return (
    <div className="relative">
      <CommandInput
        value={query}
        onValueChange={onQueryChange}
        placeholder="Search chats, projects, memories…"
        // Margin, not padding: the control owns its own spacing, and since it
        // renders transparent the reserved strip reads the same either way —
        // 64px clears the clear button plus the Esc hint, 40px the hint alone.
        className={query ? "mr-16" : "mr-10"}
      />
      {query && (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          className="absolute top-1/2 right-9 -translate-y-1/2"
          onClick={() => onQueryChange("")}
        >
          <XIcon />
          <span className="sr-only">Clear search</span>
        </Button>
      )}
      <Kbd className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2">
        Esc
      </Kbd>
    </div>
  );
}

function CommandPaletteActions({
  onNewChat,
  onNextUnseen,
  onOpen,
}: {
  onNewChat: () => void;
  onNextUnseen: () => void;
  onOpen: (href: Route) => void;
}) {
  const nextUnseenShortcut = useShortcutHint("chat.nextUnseen").label;

  return (
    <CommandGroup heading="Actions">
      <CommandItem onSelect={onNewChat}>
        <SquarePenIcon />
        New chat
      </CommandItem>
      {/* The value keeps the shortcut's text out of the search. */}
      <CommandItem value="Next unseen chat" onSelect={onNextUnseen}>
        <MessageSquareDotIcon />
        Next unseen chat
        <CommandShortcut>{nextUnseenShortcut}</CommandShortcut>
      </CommandItem>
      <CommandItem onSelect={() => onOpen("/settings")}>
        <SettingsIcon />
        Settings
      </CommandItem>
      <CommandItem onSelect={() => onOpen("/settings/shortcuts")}>
        <KeyboardIcon />
        Keyboard shortcuts
      </CommandItem>
    </CommandGroup>
  );
}

type CommandPaletteSearchResultsProps = {
  query: string;
  resultsStale: boolean;
  isSearching: boolean;
  retryFailedSearch: (() => void) | undefined;
  results: Array<ChatSearchResult> | undefined;
  onSelectChat: (chatId: string) => void;
};

/** The row that says a search is running or has failed, if either is so. */
function CommandPaletteSearchStatus({
  query,
  resultsStale,
  isSearching,
  retryFailedSearch,
  results,
}: Omit<CommandPaletteSearchResultsProps, "onSelectChat">) {
  if (
    resultsStale ||
    (isSearching && (retryFailedSearch || !results?.length))
  ) {
    return (
      // Disabled item keeps cmdk's count non-zero, so "Searching…" and
      // cmdk's own CommandEmpty never render together. Also covers
      // the mid-debounce window (resultsStale): searchResults still
      // answers the PREVIOUS term there, and — since server results
      // now bypass cmdk's filter entirely (see
      // passThroughServerResultsFilter) — showing them unguarded
      // would flash the old term's matches for up to 300ms.
      <CommandItem disabled value={`${query} searching`}>
        <LoaderCircleIcon className="animate-spin" />
        Searching…
      </CommandItem>
    );
  }

  if (!retryFailedSearch) return null;

  return (
    // The prefix passes cmdk's filter, so this row also keeps CommandEmpty
    // from claiming that nothing matched. The key makes it a new row after
    // "Searching…", which cmdk then selects for Enter.
    <CommandItem
      key="failed"
      value={FAILED_SEARCH_VALUE}
      onSelect={retryFailedSearch}
    >
      <CircleAlertIcon />
      Could not search chats.
      <CommandShortcut>Try again</CommandShortcut>
    </CommandItem>
  );
}

/** The "Chats" group while a search term is active — server-matched and
 *  -ordered results, distinct from the client-side recent-chats list below. */
function CommandPaletteSearchResults({
  onSelectChat,
  ...status
}: CommandPaletteSearchResultsProps) {
  return (
    <CommandGroup heading="Chats">
      <CommandPaletteSearchStatus {...status} />
      {status.results?.map((result) => (
        <CommandItem
          key={result.id}
          // The server already matched and ordered these by title,
          // snippet, AND message content. The value's prefix makes
          // passThroughServerResultsFilter an unconditional match, so
          // cmdk neither hides content-only matches nor re-ranks this
          // group. The id keeps the highlight when a refresh changes
          // the row's text.
          value={searchResultValue(result)}
          onSelect={() => onSelectChat(result.id)}
        >
          <MessageSquareTextIcon />
          <div className="flex min-w-0 flex-col">
            <span className="truncate">
              {result.title ?? UNTITLED_CHAT_LABEL}
            </span>
            {result.snippet && (
              <span className="truncate text-xs text-muted-foreground">
                {result.snippet}
              </span>
            )}
          </div>
          <CommandShortcut>Chat</CommandShortcut>
        </CommandItem>
      ))}
    </CommandGroup>
  );
}

/** The client-side recent-chats list, distinct from the server search results
 *  above: shown at rest, and below a search that failed without results. */
function CommandPaletteRecentChats({
  heading,
  chats,
  onSelectChat,
}: {
  heading: string;
  chats: Array<ChatResponse>;
  onSelectChat: (chatId: string) => void;
}) {
  if (chats.length === 0) return null;

  return (
    <CommandGroup heading={heading}>
      {chats.map((chat) => (
        <CommandItem
          key={chat.id}
          value={recentChatValue(chat)}
          onSelect={() => onSelectChat(chat.id)}
        >
          <MessageSquareTextIcon />
          <div className="flex min-w-0 flex-col">
            <span className="truncate">
              {chat.title ?? UNTITLED_CHAT_LABEL}
            </span>
            {chat.lastMessage && (
              <span className="truncate text-xs text-muted-foreground">
                {chat.lastMessage}
              </span>
            )}
          </div>
          <CommandShortcut>Chat</CommandShortcut>
        </CommandItem>
      ))}
    </CommandGroup>
  );
}

/**
 * Global Cmd/Ctrl+K command palette: quick actions and jump-to-chat
 * (searching both title AND message content once >= 2 chars are typed).
 * Mounted once in the signed-in shell. cmdk's `CommandDialog` here is a plain
 * Dialog wrapper — it does NOT bind its own Cmd+K, so this single listener
 * is the only one.
 *
 * This IS the sidebar's "Search" surface (its trigger just calls `open()`,
 * same as ⌘K) — the design's dedicated "Search" overlay (a top-anchored
 * modal listing grouped chats/projects/memories) turned out to describe this
 * dialog's active-search state, not a separate popover. Actions stay mounted
 * at all times (so "settings"/"new chat" are still searchable via cmdk's own
 * fuzzy filter) — crossing MIN_SEARCH_LENGTH only swaps the recent-chats list
 * (cmdk's client-side title filter) for the server content-search "Chats"
 * group; projects/memories don't exist yet, so only "Chats" ever renders
 * there. Model switching (previously a "Switch model" group here) has its
 * own dedicated UI (`model-selector.tsx`) and was dropped from this surface
 * — with 13 static models it also pushed "Chats" below the dialog's visible
 * scroll area, hiding recent chats at rest. Both the recent-chats list and
 * the content-search results render the same `lastMessage`/`snippet`
 * excerpt line under the title (matching the sidebar chat list's own
 * excerpt) — the two "Chats" states are the same row shape either way.
 *
 * The query is DELIBERATELY not reset when the dialog closes: selecting a
 * search result navigates away and closes the palette, but the query and
 * its results stay put in state, so reopening (⌘K or the sidebar trigger)
 * lands right back on the same result set to try the next one — no
 * retyping. A dedicated clear button in the input is the explicit way out
 * of a stale query.
 */
type CommandPaletteListProps = {
  query: string;
  recentChats: Array<ChatResponse>;
  results: Array<ChatSearchResult> | undefined;
  isSearching: boolean;
  retryFailedSearch: (() => void) | undefined;
  searching: boolean;
  resultsStale: boolean;
  onSelectChat: (chatId: string) => void;
  onNewChat: () => void;
  onNextUnseen: () => void;
  onOpen: (href: Route) => void;
};

/** The dialog's results list — split out from `CommandPaletteProvider` so
 *  that component composes only the dialog chrome around it. */
function CommandPaletteList({
  query,
  recentChats,
  results,
  isSearching,
  retryFailedSearch,
  searching,
  resultsStale,
  onSelectChat,
  onNewChat,
  onNextUnseen,
  onOpen,
}: CommandPaletteListProps) {
  return (
    <CommandList>
      <CommandEmpty>No matches. Try another term.</CommandEmpty>

      <CommandPaletteActions
        onNewChat={onNewChat}
        onNextUnseen={onNextUnseen}
        onOpen={onOpen}
      />

      {searching && (
        <CommandPaletteSearchResults
          query={query}
          resultsStale={resultsStale}
          isSearching={isSearching}
          retryFailedSearch={retryFailedSearch}
          results={results}
          onSelectChat={onSelectChat}
        />
      )}
      <CommandPaletteRecentChats
        heading={searching ? "Recent chats" : "Chats"}
        chats={recentChats}
        onSelectChat={onSelectChat}
      />
    </CommandList>
  );
}

/** What selecting a row does, each after the palette has closed. */
function usePaletteActions(setOpen: (open: boolean) => void) {
  const router = useRouter();
  const run = useCloseThenRun(setOpen);
  const openNextUnseenChat = useNextUnseenChat();

  return {
    onSelectChat: (chatId: string) => run(() => router.push(`/chat/${chatId}`)),
    onNewChat: () =>
      run(() => {
        requestNewChat();
        router.push("/");
      }),
    onNextUnseen: () => run(() => void openNextUnseenChat()),
    onOpen: (href: Route) => run(() => router.push(href)),
  };
}

/** The dialog itself. The provider mounts it on the first open and keeps it
 *  mounted, so the query survives a close (see above). */
export function CommandPaletteDialog({
  open,
  setOpen,
}: {
  open: boolean;
  setOpen: (open: boolean) => void;
}) {
  const actions = usePaletteActions(setOpen);
  const [query, setQuery] = useState("");
  const { highlightedRow, ...rows } = useListedRows(open, query);

  return (
    <CommandDialog
      open={open}
      onOpenChange={setOpen}
      title="Command palette"
      // Design's Search overlay is top-anchored (~14vh — top-1/7 is the
      // nearest scale fraction at 14.29%), not centered, and wider than the
      // shadcn dialog default (max-w-xl is the 36rem the design calls for).
      // The --popover surface comes from the Command inside, which fills the
      // p-0 dialog content edge to edge, so this states no colour of its own.
      // No X close button — the design shows only the Esc hint, and the two
      // would overlap in the same top-right corner.
      className="top-1/7 translate-y-0 sm:max-w-xl"
      showCloseButton={false}
      // Server search results are authoritative (already ILIKE-matched and
      // ordered by the api) — pass them through cmdk's filter untouched;
      // everything else (Actions, recent chats) still gets cmdk's normal
      // fuzzy filter. See passThroughServerResultsFilter.
      commandProps={{
        filter: passThroughServerResultsFilter,
        ...highlightedRow,
      }}
    >
      <CommandPaletteSearchInput query={query} onQueryChange={setQuery} />
      <CommandPaletteList {...rows} query={query} {...actions} />
    </CommandDialog>
  );
}
