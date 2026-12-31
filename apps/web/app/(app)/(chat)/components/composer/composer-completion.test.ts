import { describe, expect, it } from "vitest";

import {
  afterEdit,
  afterSelect,
  CLOSED,
  closeList,
  completionEdit,
  completionKeyAction,
  dismiss,
  matchingEntries,
  openCompletion,
  type CompletionState,
  type OpenCompletion,
} from "./composer-completion";

/** A draft with `|` at the caret, or around a selected range. */
function draft(marked: string) {
  const [before = "", ...rest] = marked.split("|");
  const start = before.length;

  return {
    text: before + rest.join(""),
    selection: {
      start,
      end: rest.length === 2 ? start + (rest[0]?.length ?? 0) : start,
    },
  };
}

function edited(marked: string, state: CompletionState = CLOSED) {
  const { text, selection } = draft(marked);

  return afterEdit(state, text, selection);
}

function selected(marked: string, state: CompletionState) {
  const { text, selection } = draft(marked);

  return afterSelect(state, text, selection);
}

const entry = (name: string) => ({ name, description: `What ${name} does` });

describe("afterEdit", () => {
  it.each([
    ["/|", { kind: "command", index: 0, query: "" }],
    ["/re|the release", { kind: "command", index: 0, query: "re" }],
    ["Compare with $re|", { kind: "skill", index: 13, query: "re" }],
    ["`a` and $re|", { kind: "skill", index: 8, query: "re" }],
    ["/rename $re|", { kind: "skill", index: 8, query: "re" }],
  ])("reads the token at the caret of %s", (marked, token) => {
    expect(edited(marked).token).toEqual(token);
  });

  it.each([
    "|/rename",
    " /ren|",
    "/rename |",
    "/rename\n|",
    "it costs $5|",
    "USD$re|",
    String.raw`\$re|`,
    "```\n$re|",
    "`echo $re|`",
    "$|re|",
  ])("reads no token at the caret of %s", (marked) => {
    expect(edited(marked).token).toBeNull();
  });
});

describe("afterSelect", () => {
  it("opens nothing", () => {
    expect(selected("ask $re|view", CLOSED)).toBe(CLOSED);
  });

  it("keeps the state while the caret stays", () => {
    const open = { ...edited("$re|"), movedTo: "review" };
    expect(selected("$re|", open)).toBe(open);
  });

  it("follows the caret inside the word and highlights the first again", () => {
    const open = { ...edited("$rev|"), movedTo: "review" };
    expect(selected("$r|ev", open)).toMatchObject({
      token: { query: "r" },
      movedTo: null,
    });
  });

  it.each(["go |$re", "|go $re", "go $|re|", "|go $re|"])(
    "closes the list for the selection %s",
    (marked) => {
      expect(selected(marked, edited("go $re|")).token).toBeNull();
    },
  );
});

describe("dismiss", () => {
  const dismissed = dismiss(edited("go $r|"));

  it("closes the list for the word, whatever is typed in it", () => {
    expect(dismissed.token).toBeNull();
    const longer = edited("go $re|", dismissed);
    expect(longer.token).toBeNull();
    expect(edited("go $|", longer).token).toBeNull();
    expect(edited("go $re|", selected("go $r|e", longer)).token).toBeNull();
    expect(edited("go $re|", closeList(longer)).token).toBeNull();
  });

  it("opens again once the caret left the word", () => {
    const left = selected("|go $r", dismissed);
    expect(edited("go $re|", left).token).not.toBeNull();
  });

  it("opens again for a trigger typed again", () => {
    const removed = edited("go |", dismissed);
    expect(edited("go $|", removed).token).not.toBeNull();
  });

  it("opens again for a trigger typed over the word", () => {
    const over = selected("go |$r|", dismissed);
    expect(edited("go $|", over).token).not.toBeNull();
  });

  it("opens for another trigger", () => {
    expect(edited("go $r $|", dismissed).token).not.toBeNull();
  });
});

describe("matchingEntries", () => {
  it("orders by the match and then by the name", () => {
    const entries = [
      "report-pdf",
      "pdf-forms",
      "pdfs",
      "a-pdf-b",
      "pdf",
      "mypdf",
    ].map(entry);

    expect(matchingEntries(entries, "pdf").map(({ name }) => name)).toEqual([
      "pdf",
      "pdf-forms",
      "pdfs",
      "a-pdf-b",
      "report-pdf",
    ]);
  });

  it("holds every entry without a filter", () => {
    const entries = Array.from({ length: 60 }, (_, i) => entry(`s${i}`));
    expect(matchingEntries(entries, "")).toHaveLength(60);
  });
});

function opened(
  marked: string,
  names: Array<string>,
  {
    notices = [],
    movedTo = null,
  }: {
    notices?: Array<string>;
    movedTo?: string | null;
  } = {},
): OpenCompletion {
  const list = openCompletion(
    { ...edited(marked), movedTo },
    names.map(entry),
    notices,
  );

  if (list === null) throw new Error(`no list for ${marked}`);

  return list;
}

describe("openCompletion", () => {
  it("is null without a token, and without an entry and a notice", () => {
    expect(openCompletion(CLOSED, [entry("a")], ["Loading"])).toBeNull();
    expect(openCompletion(edited("$z|"), [entry("a")], [])).toBeNull();
  });

  it("holds a notice alone", () => {
    expect(opened("$z|", ["a"], { notices: ["Loading"] })).toMatchObject({
      entries: [],
      active: undefined,
    });
  });

  it("highlights the first entry when the highlighted one is gone", () => {
    expect(opened("$a|", ["ab", "ac"], { movedTo: "zz" })).toMatchObject({
      active: { name: "ab" },
      moved: false,
    });
  });
});

const NO_MODIFIER = {
  keyCode: 0,
  isComposing: false,
  shiftKey: false,
  ctrlKey: false,
  altKey: false,
  metaKey: false,
};

const press = (
  list: OpenCompletion,
  key: string,
  overrides: Partial<typeof NO_MODIFIER> = {},
  touch = false,
) => completionKeyAction(list, { ...NO_MODIFIER, key, ...overrides }, touch);

describe("completionKeyAction", () => {
  const list = opened("$re|", ["report", "review", "review-pr"]);

  it.each([
    ["ArrowDown", "review"],
    ["ArrowUp", "review-pr"],
  ])("moves the highlight around the ends with %s", (key, name) => {
    expect(press(list, key)).toEqual({ kind: "move", to: entry(name) });
  });

  it("returns to the first entry after the last", () => {
    const last = opened("$re|", ["report", "review"], { movedTo: "review" });
    expect(press(last, "ArrowDown")).toMatchObject({ to: { name: "report" } });
  });

  it.each(["Tab", "Enter"])("chooses the highlighted entry with %s", (key) => {
    expect(press(list, key)).toEqual({
      kind: "choose",
      entry: entry("report"),
    });
  });

  it.each(["shiftKey", "ctrlKey", "altKey", "metaKey"])(
    "leaves a key with %s to the field",
    (modifier) => {
      for (const key of ["ArrowDown", "Tab", "Enter", "Escape"]) {
        expect(press(list, key, { [modifier]: true })).toBeNull();
      }
    },
  );

  it("leaves the keys of a composition to the field", () => {
    expect(press(list, "Enter", { isComposing: true })).toBeNull();
    expect(press(list, "Enter", { keyCode: 229 })).toBeNull();
  });

  it.each(["a", "Home", "ArrowLeft", "Backspace"])(
    "leaves %s to the field",
    (key) => {
      expect(press(list, key)).toBeNull();
    },
  );

  it("takes only Escape with a notice alone", () => {
    const notice = opened("$z|", [], { notices: ["Loading"] });

    for (const key of ["ArrowDown", "Tab", "Enter"])
      expect(press(notice, key)).toBeNull();
    expect(press(notice, "Escape")).toEqual({ kind: "close" });
  });

  it("lets Enter send a complete name, and Tab choose it", () => {
    const complete = opened("$review|", ["review", "review-pr"]);
    expect(press(complete, "Enter")).toBeNull();
    expect(press(complete, "Tab")).toMatchObject({ kind: "choose" });
  });

  it("lets Enter send while a skill can be missing, until the owner moves", () => {
    const names = ["deploy-prod"];
    const notices = ["Some skills could not be read."];
    expect(press(opened("$deploy|", names, { notices }), "Enter")).toBeNull();
    const movedTo = "deploy-prod";
    expect(
      press(opened("$deploy|", names, { notices, movedTo }), "Enter"),
    ).toMatchObject({ kind: "choose" });
  });

  it("lets Enter add a line on a touch keyboard", () => {
    expect(press(list, "Enter", {}, true)).toBeNull();
    expect(press(list, "Tab", {}, true)).toMatchObject({ kind: "choose" });
  });
});

/** The draft after `name` is chosen, with `|` at the caret. */
function chosen(marked: string, name: string): string {
  const { text, token } = edited(marked);

  if (token === null) throw new Error(`no token in ${marked}`);
  const { start, end, insert } = completionEdit(text, token, name);

  return `${text.slice(0, start)}${insert}|${text.slice(end)}`;
}

describe("completionEdit", () => {
  it.each([
    ["$te|", "$technical-writing |"],
    ["use $te| for this", "use $technical-writing |for this"],
    ["use $te|  for this", "use $technical-writing | for this"],
    ["use $te|, then", "use $technical-writing |, then"],
    ["use $te|\nthen", "use $technical-writing |\nthen"],
  ])("replaces the token of %s", (marked, result) => {
    expect(chosen(marked, "technical-writing")).toBe(result);
  });

  it("puts a command before text that exists", () => {
    expect(chosen("/|the release", "rename")).toBe("/rename |the release");
  });
});
