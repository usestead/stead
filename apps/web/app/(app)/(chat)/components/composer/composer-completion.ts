import { skillMentionAt } from "@workspace/runtime-safety";

/*
 * The rules of the completion list, without React: which token the caret is
 * in, when a list opens and closes, what it holds, and what a key does.
 */

export type CompletionKind = "command" | "skill";

/** The text from a trigger to the caret. */
export type CompletionToken = {
  kind: CompletionKind;
  /** Index of the `/` or the `$`. */
  index: number;
  /** The text between the trigger and the caret. */
  query: string;
};

export type CompletionEntry = {
  name: string;
  description: string;
  /** What a command takes after its name, as in `[title]`. */
  argument?: string;
  /** The skill comes from the Workspace of the Chat. */
  fromWorkspace?: boolean;
};

export type CompletionState = {
  /** The draft that this state describes; it is void for any other text. */
  text: string;
  /** The token whose list may show, or null while the list is closed. */
  token: CompletionToken | null;
  /** The trigger that Escape closed the list for. */
  dismissed: number | null;
  /** The entry that the arrow keys highlighted; null highlights the first. */
  movedTo: string | null;
};

export const CLOSED: CompletionState = {
  text: "",
  token: null,
  dismissed: null,
  movedTo: null,
};

/** The selection of the message field; a caret has equal ends. */
type Selection = { start: number; end: number };

const TRIGGERS = { command: "/", skill: "$" } as const;

export function triggerOf(kind: CompletionKind): string {
  return TRIGGERS[kind];
}

/** The token that ends at `caret`. The API reads a command name from the `/`
 *  at the start of the text to the first white space. */
function tokenAt(text: string, caret: number): CompletionToken | null {
  if (caret > 0 && text.startsWith("/") && !/\s/u.test(text.slice(0, caret))) {
    return { kind: "command", index: 0, query: text.slice(1, caret) };
  }

  const mention = skillMentionAt(text, caret);

  return mention === undefined ? null : { kind: "skill", ...mention };
}

/** The token of a caret, and none for a selected range. */
function tokenOf(text: string, { start, end }: Selection) {
  return start === end ? tokenAt(text, start) : null;
}

/** The state after the text changed: the only way for a list to open. */
export function afterEdit(
  state: CompletionState,
  text: string,
  selection: Selection,
): CompletionState {
  const token = tokenOf(text, selection);

  const dismissed =
    token !== null && token.index === state.dismissed ? token.index : null;

  return {
    text,
    token: dismissed === null ? token : null,
    dismissed,
    movedTo: null,
  };
}

/** The state after the selection moved, which can only close a list. It is
 *  the same object when nothing changed. */
export function afterSelect(
  state: CompletionState,
  text: string,
  selection: Selection,
): CompletionState {
  const index = state.token?.index ?? state.dismissed;

  if (index === null) return state;

  const inWord = [selection.start, selection.end].every(
    (position) => tokenAt(text, position)?.index === index,
  );

  // Outside the word, also when a range covers its trigger.
  if (!inWord) return { ...CLOSED, text };

  if (state.token === null) return state;
  const token = tokenOf(text, selection);

  return token?.query === state.token.query
    ? state
    : { ...state, token, movedTo: null };
}

/** The state after the field lost the focus. */
export function closeList(state: CompletionState): CompletionState {
  return state.token === null
    ? state
    : { ...state, token: null, movedTo: null };
}

/** The state after Escape: this trigger opens no list again. */
export function dismiss(state: CompletionState): CompletionState {
  return {
    ...closeList(state),
    dismissed: state.token?.index ?? state.dismissed,
  };
}

/** How well a name matches; a lower number is better. */
function matchRank(name: string, query: string): number | null {
  if (name === query) return 0;

  if (name.startsWith(query)) return 1;

  return name.includes(`-${query}`) ? 2 : null;
}

/** The entries whose name matches `query`: the complete name, then the start
 *  of the name, then the start of a part, and the name within each. */
export function matchingEntries(
  entries: ReadonlyArray<CompletionEntry>,
  query: string,
): Array<CompletionEntry> {
  return entries
    .flatMap((entry) => {
      const rank = matchRank(entry.name, query);

      return rank === null ? [] : [{ entry, rank }];
    })
    .sort(
      (left, right) =>
        left.rank - right.rank || (left.entry.name < right.entry.name ? -1 : 1),
    )
    .map(({ entry }) => entry);
}

/** The list on the screen. */
export type OpenCompletion = {
  token: CompletionToken;
  /** Best match first. */
  entries: ReadonlyArray<CompletionEntry>;
  /** The highlighted entry; undefined when the list holds only a notice. */
  active: CompletionEntry | undefined;
  /** What the list says about missing skills. */
  notices: ReadonlyArray<string>;
  /** The owner moved the highlight to `active`. */
  moved: boolean;
};

/** The list of `state`, or null when there is nothing to show. */
export function openCompletion(
  { token, movedTo }: CompletionState,
  candidates: ReadonlyArray<CompletionEntry>,
  notices: ReadonlyArray<string>,
): OpenCompletion | null {
  if (token === null) return null;
  const entries = matchingEntries(candidates, token.query);

  if (entries.length === 0 && notices.length === 0) return null;
  const moved = entries.find((entry) => entry.name === movedTo);

  return {
    token,
    entries,
    active: moved ?? entries[0],
    notices,
    moved: moved !== undefined,
  };
}

type CompletionKey = {
  key: string;
  keyCode: number;
  isComposing: boolean;
  shiftKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
};

export type KeyAction =
  | { kind: "close" }
  | { kind: "move"; to: CompletionEntry }
  | { kind: "choose"; entry: CompletionEntry };

/** A key of an active IME composition, or one with a modifier. */
function belongsToField(key: CompletionKey): boolean {
  return (
    key.isComposing ||
    key.keyCode === 229 ||
    key.shiftKey ||
    key.ctrlKey ||
    key.altKey ||
    key.metaKey
  );
}

/** Whether Enter sends although the list is open: nothing is left to insert,
 *  or a missing skill can have the name that the owner typed. */
function enterSends({ token, active, moved, notices }: OpenCompletion) {
  return active?.name === token.query || (notices.length > 0 && !moved);
}

/** What `key` does to the open list, or null when it belongs to the field.
 *  On a touch keyboard Enter adds a line. */
export function completionKeyAction(
  list: OpenCompletion,
  key: CompletionKey,
  touch: boolean,
): KeyAction | null {
  if (belongsToField(key)) return null;

  if (key.key === "Escape") return { kind: "close" };
  const { active, entries } = list;

  if (active === undefined) return null;

  if (key.key === "ArrowDown" || key.key === "ArrowUp") {
    const step = key.key === "ArrowDown" ? 1 : -1;

    const next = entries.at((entries.indexOf(active) + step) % entries.length);

    return next === undefined ? null : { kind: "move", to: next };
  }

  const chooses =
    key.key === "Tab" || (key.key === "Enter" && !touch && !enterSends(list));

  return chooses ? { kind: "choose", entry: active } : null;
}

/** The edit that puts `name` in place of the token. It takes in a space that
 *  already follows, so the caret ends after exactly one. */
export function completionEdit(
  text: string,
  { kind, index, query }: CompletionToken,
  name: string,
) {
  const caret = index + 1 + query.length;

  return {
    start: index,
    end: text[caret] === " " ? caret + 1 : caret,
    insert: `${triggerOf(kind)}${name} `,
  };
}
