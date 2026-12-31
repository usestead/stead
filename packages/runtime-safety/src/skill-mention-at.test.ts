import {
  isMentionableSkillName,
  parseSkillMentions,
  skillMentionAt,
  type SkillMention,
} from "./skill-mention";

/** The token at the `|` in `marked`, which stands for the caret. */
function at(marked: string): ReturnType<typeof skillMentionAt> {
  const caret = marked.indexOf("|");

  return skillMentionAt(marked.replace("|", ""), caret);
}

describe("skillMentionAt", () => {
  it("returns the text from the dollar to the caret", () => {
    expect(at("use $tech| now")).toEqual({ index: 4, query: "tech" });
    expect(at("use $te|ch now")).toEqual({ index: 4, query: "te" });
    expect(at("$|tech")).toEqual({ index: 0, query: "" });
  });

  it("returns a name that is empty or not complete", () => {
    expect(at("use $|")).toEqual({ index: 4, query: "" });
    expect(at("$pdf-|")).toEqual({ index: 0, query: "pdf-" });
    expect(at("$2f|")).toEqual({ index: 0, query: "2f" });
  });

  it("does not look at what follows the caret", () => {
    expect(at("$pdf|_tools")).toEqual({ index: 0, query: "pdf" });
    expect(at("$|PDF")).toEqual({ index: 0, query: "" });
    expect(at("$a|--")).toEqual({ index: 0, query: "a" });
  });

  it.each([
    ["no dollar", "pdf|"],
    ["an empty text", "|"],
    ["the caret before the dollar", "use |$pdf"],
    ["the caret after the token", "$pdf |"],
    ["a quantity", "costs $5|"],
    ["a price range", "costs $5-10|"],
    ["an open price range", "costs $5-|"],
    ["a leading hyphen", "$-a|"],
    ["a doubled hyphen", "$pdf--x|"],
    ["a name over 64 characters", `$${"a".repeat(65)}|`],
    ["an escaped dollar", String.raw`\$pdf|`],
    ["a dollar inside a word", "usd$pdf|"],
    ["a closed fence", "```\n$pdf|\n```\n"],
    ["an open fence", "```\n$pdf|"],
    ["an inline span", "use `$pdf|` here"],
    ["a span that closes on a later line", "use `$pdf|\nhere`"],
    ["a longer span over several lines", "``\n$pdf|\n``"],
  ])("returns nothing for %s", (_label, marked) => {
    expect(at(marked)).toBeUndefined();
  });

  it("accepts a name of exactly 64 characters", () => {
    expect(at(`$${"a".repeat(64)}|`)).toMatchObject({ index: 0 });
  });

  it("reads an unclosed inline backtick as literal text, as a send does", () => {
    expect(at("use `$pdf|")).toEqual({ index: 5, query: "pdf" });
    expect(parseSkillMentions("use `$pdf")).toEqual([
      { name: "pdf", index: 5 },
    ]);
  });

  it("finds a token before, between, and after code", () => {
    expect(at("use $pdf| on `file`")).toMatchObject({ index: 4 });
    expect(at("`a` $pdf|\n`b`")).toMatchObject({ index: 4 });
    expect(at("```\na\n```\n$pdf|")).toMatchObject({ index: 10 });
    expect(at(String.raw`\\$pdf|`)).toMatchObject({ index: 2 });
  });
});

/*
 * Every text of up to five pieces, from an alphabet with each character class
 * and each code marker of the grammar. The set is small enough to check whole,
 * so the property needs no random generator.
 */
const PIECES = ["$a", "$", "a", "5", "-", "`", "```\n", "\\", " ", "A"];

function* textsUpTo(pieces: number): Generator<string> {
  yield "";

  if (pieces === 0) return;

  for (const rest of textsUpTo(pieces - 1)) {
    for (const piece of PIECES) yield piece + rest;
  }
}

/**
 * Each mention with its repeats, which `parseSkillMentions` leaves out: a full
 * stop in place of the `$` of a found mention shows the parser the next one.
 */
function everyMention(text: string): Array<SkillMention> {
  const found = parseSkillMentions(text);

  if (found.length === 0) return [];
  const characters = text.split("");

  for (const { index } of found) characters[index] = ".";

  return [...found, ...everyMention(characters.join(""))];
}

/** The complete names that `skillMentionAt` gives where a token ends. */
function mentionsAtCarets(text: string): Array<SkillMention> {
  const found: Array<SkillMention> = [];

  for (let caret = 1; caret <= text.length; caret += 1) {
    const token = skillMentionAt(text, caret);

    if (token === undefined || !isMentionableSkillName(token.query)) continue;

    if (/^[\w-]/u.test(text.slice(caret))) continue;
    found.push({ name: token.query, index: token.index });
  }

  return found;
}

describe("skillMentionAt against parseSkillMentions", () => {
  it("gives a complete name at the end of exactly the mentions of the parser, repeats included", () => {
    const different: Array<string> = [];
    let mentions = 0;

    for (const text of new Set(textsUpTo(5))) {
      const parsed = everyMention(text).sort((a, b) => a.index - b.index);
      mentions += parsed.length;

      if (JSON.stringify(parsed) !== JSON.stringify(mentionsAtCarets(text)))
        different.push(JSON.stringify(text));
    }

    expect(different).toEqual([]);
    expect(mentions).toBeGreaterThan(10_000);
  });
});

describe("isMentionableSkillName", () => {
  it("needs a valid name with a letter", () => {
    expect(isMentionableSkillName("2fa")).toBe(true);
    expect(isMentionableSkillName("5")).toBe(false);
    expect(isMentionableSkillName("pdf-")).toBe(false);
  });
});
