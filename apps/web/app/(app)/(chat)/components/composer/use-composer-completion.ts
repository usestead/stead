import {
  useId,
  useState,
  type ChangeEvent,
  type Dispatch,
  type KeyboardEvent,
  type RefObject,
  type SetStateAction,
  type SyntheticEvent,
} from "react";

import { CHAT_COMMANDS } from "@/lib/services/chat/deliveries";
import { useOpenChat } from "@/lib/services/chat/queries";
import { useSkillMentionsQuery } from "@/lib/services/skills/queries";

import {
  afterEdit,
  afterSelect,
  CLOSED,
  closeList,
  completionEdit,
  completionKeyAction,
  dismiss,
  openCompletion,
  type CompletionEntry,
  type CompletionKind,
  type CompletionState,
  type OpenCompletion,
} from "./composer-completion";
import { touchOnly } from "./prompt-input";

const COMMAND_ENTRIES: ReadonlyArray<CompletionEntry> = Object.entries(
  CHAT_COMMANDS,
).map(([name, command]) => ({ name, ...command }));

/** What the composer's page knows about the Chat that the draft goes to. */
export type CompletionChat = {
  chatId: string;
  /** The API stored the Chat: a send runs commands, and its skills include
   *  those of its Workspace. */
  stored: boolean;
  /** The draft has an attachment, so a send runs no command. */
  attached: boolean;
  /** The new Chat starts in a chosen working directory. */
  startsInDirectory: boolean;
};

function skillNotices(
  {
    data,
    isPending,
    isError,
    isFetching,
  }: ReturnType<typeof useSkillMentionsQuery>,
  startsInDirectory: boolean,
): Array<string> {
  const notices: Array<string> = [];

  if (isPending) notices.push("Loading skills…");
  else if (isError && !isFetching)
    notices.push("The skills could not be loaded.");
  else if (data?.complete === false)
    notices.push("Some skills could not be read.");

  if (startsInDirectory)
    notices.push("Skills of the Workspace show after the first message.");

  return notices;
}

/** Whether a send runs `text` as a command. It is then no message, and a `$`
 *  in it loads no skill. */
function runsAsCommand(text: string, { stored, attached }: CompletionChat) {
  const [name = ""] = text.split(/\s/u, 1);

  return (
    stored &&
    !attached &&
    name.startsWith("/") &&
    Object.hasOwn(CHAT_COMMANDS, name.slice(1))
  );
}

/** The entries and notices for the token that the caret is in. */
function useCompletionSource(
  kind: CompletionKind | undefined,
  { chatId, stored, attached, startsInDirectory }: CompletionChat,
) {
  const chat = useOpenChat(stored ? chatId : undefined, { fetch: false });

  const skills = useSkillMentionsQuery(
    stored
      ? { chatId, workspaceGeneration: chat?.workspaceGeneration ?? null }
      : null,
    kind === "skill",
  );

  if (kind !== "skill") {
    const runs = kind === "command" && stored && !attached;

    return { entries: runs ? COMMAND_ENTRIES : [], notices: [] };
  }

  return {
    entries: (skills.data?.items ?? []).map(
      ({ name, description, origin }): CompletionEntry => ({
        name,
        description,
        fromWorkspace: origin === "workspace",
      }),
    ),
    notices: skillNotices(skills, startsInDirectory && !stored),
  };
}

/** Replaces a range of the field as one step of its undo history. */
function replaceText(
  field: HTMLTextAreaElement,
  { start, end, insert }: ReturnType<typeof completionEdit>,
) {
  field.focus({ preventScroll: true });
  field.setSelectionRange(start, end);

  // Deprecated without a replacement: it alone keeps the undo history.
  if (document.execCommand("insertText", false, insert)) return;
  field.setRangeText(insert, start, end, "end");
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

function selectionOf({ selectionStart, selectionEnd }: HTMLTextAreaElement) {
  return { start: selectionStart, end: selectionEnd };
}

export function optionId(listId: string, name: string): string {
  return `${listId}-${name}`;
}

/** What the message field says about its list; it keeps its own role. */
function fieldAria(list: OpenCompletion | null, listId: string) {
  const active = list?.active;

  return {
    "aria-autocomplete": "list",
    "aria-controls": active && listId,
    "aria-activedescendant": active && optionId(listId, active.name),
  } as const;
}

/** Follows the text and the caret of the field. */
function fieldEvents(
  setState: Dispatch<SetStateAction<CompletionState>>,
  onInputChange: (value: string) => void,
) {
  return {
    onChange: ({ target }: ChangeEvent<HTMLTextAreaElement>) => {
      const { value } = target;
      const selection = selectionOf(target);
      setState((current) => afterEdit(current, value, selection));
      onInputChange(value);
    },
    onSelect: ({ currentTarget }: SyntheticEvent<HTMLTextAreaElement>) => {
      const { value } = currentTarget;
      const selection = selectionOf(currentTarget);
      setState((current) => afterSelect(current, value, selection));
    },
    onBlur: () => setState(closeList),
  };
}

type ComposerCompletionArgs = {
  input: string;
  onInputChange: (value: string) => void;
  disabled: boolean;
  chat: CompletionChat;
  /** The form that holds the message field. */
  card: RefObject<HTMLFormElement | null>;
};

/**
 * The completion of commands and skills in the message field: the list to
 * show, and the props that the field needs for it. The focus never leaves the
 * field.
 */
export function useComposerCompletion({
  input,
  onInputChange,
  disabled,
  chat,
  card,
}: ComposerCompletionArgs) {
  const listId = useId();
  const [state, setState] = useState(CLOSED);

  // A text that the owner did not type here, such as a cleared draft, and a
  // locked composer close the list for good.
  if (state !== CLOSED && (disabled || state.text !== input)) setState(CLOSED);

  const kind = state.token?.kind;

  const { entries, notices } = useCompletionSource(
    kind === "skill" && runsAsCommand(input, chat) ? undefined : kind,
    chat,
  );

  const list = openCompletion(state, entries, notices);

  const choose = (entry: CompletionEntry) => {
    const field = card.current?.querySelector("textarea");

    if (list && field)
      replaceText(field, completionEdit(input, list.token, entry.name));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    const action =
      list && completionKeyAction(list, event.nativeEvent, touchOnly());

    if (!action) return;
    // It also keeps the page's shortcuts off this key: Escape stops a Run.
    event.preventDefault();

    if (action.kind === "choose") choose(action.entry);
    else if (action.kind === "close") setState(dismiss);
    else setState((current) => ({ ...current, movedTo: action.to.name }));
  };

  return {
    listProps: { list, listId, onChoose: choose, card },
    fieldProps: {
      ...fieldAria(list, listId),
      ...fieldEvents(setState, onInputChange),
      onKeyDown,
    },
  };
}
