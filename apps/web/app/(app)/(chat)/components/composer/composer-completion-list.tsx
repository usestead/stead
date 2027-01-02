"use client";

import { useEffect, useRef, type ComponentProps, type RefObject } from "react";

import { Badge } from "@workspace/ui/components/badge";
import { Popover, PopoverContent } from "@workspace/ui/components/popover";
import { cn } from "@workspace/ui/lib/utils";

import {
  triggerOf,
  type CompletionEntry,
  type CompletionKind,
  type OpenCompletion,
} from "./composer-completion";
import { optionId } from "./use-composer-completion";

const LIST_LABEL = { command: "Commands", skill: "Skills" } as const;

const COUNTED = {
  command: { one: "command", many: "commands" },
  skill: { one: "skill", many: "skills" },
} as const;

/** What a screen reader hears when the list changes. */
function announcement({ token, entries, notices }: OpenCompletion): string {
  const noun = COUNTED[token.kind][entries.length === 1 ? "one" : "many"];

  return [`${String(entries.length)} ${noun}.`, ...notices].join(" ");
}

type OptionProps = {
  id: string;
  kind: CompletionKind;
  entry: CompletionEntry;
  active: boolean;
  onChoose: (entry: CompletionEntry) => void;
};

function CompletionOption({ id, kind, entry, active, onChoose }: OptionProps) {
  return (
    // The keys of the message field choose an entry; the focus never comes here.
    // oxlint-disable-next-line jsx-a11y/click-events-have-key-events
    <div
      id={id}
      // A native option cannot hold the description and the badge.
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
      role="option"
      aria-selected={active}
      tabIndex={-1}
      className={cn(
        "group/option cursor-default rounded-md px-2 py-1.5 select-none hover:bg-accent/50",
        active && "bg-accent text-accent-foreground hover:bg-accent",
      )}
      onClick={() => onChoose(entry)}
    >
      <div className="flex min-w-0 items-center gap-2">
        <span className="truncate font-medium">
          {triggerOf(kind)}
          {entry.name}
        </span>
        {entry.argument === undefined ? null : (
          <span className="text-muted-foreground group-aria-selected/option:text-accent-foreground">
            {entry.argument}
          </span>
        )}
        {entry.fromWorkspace ? (
          <Badge variant="outline">Workspace</Badge>
        ) : null}
      </div>
      <p className="line-clamp-2 text-xs text-muted-foreground group-aria-selected/option:text-accent-foreground">
        {entry.description}
      </p>
    </div>
  );
}

type ListProps = {
  list: OpenCompletion;
  listId: string;
  onChoose: (entry: CompletionEntry) => void;
};

function CompletionOptions({ list, listId, onChoose }: ListProps) {
  const { token, entries, active, moved } = list;
  const listbox = useRef<HTMLDivElement>(null);
  const activeId = active && optionId(listId, active.name);

  useEffect(() => {
    if (activeId === undefined) return;

    // A list that opens is not placed yet, and must not scroll the page.
    if (moved)
      document.getElementById(activeId)?.scrollIntoView({ block: "nearest" });
    else if (listbox.current) listbox.current.scrollTop = 0;
  }, [activeId, moved, token.query]);

  return (
    <div
      ref={listbox}
      id={listId}
      // A native select would take the focus from the message field.
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
      role="listbox"
      aria-label={LIST_LABEL[token.kind]}
      className="max-h-72 min-h-0 overflow-y-auto p-1"
    >
      {entries.map((entry) => (
        <CompletionOption
          key={entry.name}
          id={optionId(listId, entry.name)}
          kind={token.kind}
          entry={entry}
          active={entry === active}
          onChoose={onChoose}
        />
      ))}
    </div>
  );
}

/** The popup itself. It is no dialog, because the focus stays in the field. */
function CompletionPopover({
  card,
  ...props
}: ListProps & { card: RefObject<HTMLFormElement | null> }) {
  const { token, entries, notices } = props.list;

  return (
    // The field decides when the list closes, also for a press or an Escape
    // that the popup would take as its own.
    <Popover open onOpenChange={(_open, details) => details.cancel()}>
      <PopoverContent
        anchor={card}
        side="top"
        align="start"
        flush
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- replaces the role that the popup sets
        role="group"
        aria-label={LIST_LABEL[token.kind]}
        initialFocus={false}
        finalFocus={false}
        className="max-h-(--available-height) w-(--anchor-width)"
        // A press keeps the focus, and with it the keyboard of a phone.
        onMouseDown={(event) => event.preventDefault()}
      >
        {entries.length > 0 && <CompletionOptions {...props} />}
        {notices.map((notice) => (
          <p
            key={notice}
            className="px-3 py-2 text-xs text-muted-foreground not-first:border-t"
          >
            {notice}
          </p>
        ))}
      </PopoverContent>
    </Popover>
  );
}

/**
 * The commands or skills that complete the word at the caret, in a popover
 * above the message card. It takes no focus: the message field names the
 * highlighted entry and handles the keys.
 */
export function ComposerCompletionList({
  list,
  ...props
}: Omit<ComponentProps<typeof CompletionPopover>, "list"> & {
  list: OpenCompletion | null;
}) {
  return (
    <>
      <div aria-live="polite" className="sr-only">
        {list && announcement(list)}
      </div>
      {/* Unmounted at once when it closes, so the next Escape finds no popup. */}
      {list && <CompletionPopover {...props} list={list} />}
    </>
  );
}
