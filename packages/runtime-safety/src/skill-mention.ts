/**
 * Explicit `$skill` mention recognition (system-provided-skills D5).
 *
 * Mentions come only from user-authored text. Assistant output, quoted tool
 * results, attachments, and system reminders are never scanned, because a
 * skill load is a consequence of what the *user* asked for — not of anything a
 * model or a tool wrote back.
 *
 * Recognition is deliberately narrow. A `$name` token inside a fenced code
 * block, inside an inline code span, or written as `\$name` is an example or a
 * literal, not a request.
 */

import { isValidSkillName } from "./skill-name";

/** The name characters the grammar admits, for boundary scanning. */
const NAME_CHARACTER = /[a-z0-9-]/u;

/**
 * A character that GLUES a `$…` token to its neighbours: any letter, digit, or
 * underscore, plus the name characters themselves.
 *
 * Wider than `NAME_CHARACTER` on purpose. `USD$pdf` and `$pdf_tools` both
 * contain a complete valid name, but neither is a standalone mention — the
 * first is glued to a currency word, the second to a longer identifier. An
 * uppercase letter or an underscore is exactly what distinguishes "this is one
 * token" from "the dollar expression ended here", so both sides of the run are
 * checked against this set rather than the name grammar.
 */
const WORD_CHARACTER = /[\p{L}\p{N}_-]/u;

const HAS_LETTER = /[a-z]/u;

export type SkillMention = {
  readonly name: string;
  /** Zero-based index of the `$` in the source text. */
  readonly index: number;
};

/** The mention that ends at the caret, whose name may still be incomplete. */
export type SkillMentionToken = {
  /** Zero-based index of the `$` in the source text. */
  readonly index: number;
  /** The text between the `$` and the caret. */
  readonly query: string;
};

/**
 * Distinct skills named in first-mention order.
 *
 * A repeated mention loads the skill once: the turn's selection set is a set,
 * and loading twice would double-persist an activation for one intent.
 */
export function parseSkillMentions(text: string): ReadonlyArray<SkillMention> {
  const mentions: Array<SkillMention> = [];
  const seen = new Set<string>();

  for (const region of scanCodeRegions(text)) {
    // Boundary scanning needs the character before the region start, so a
    // mention immediately after an inline code span is still seen as preceded
    // by code (and therefore not at a boundary).
    for (const index of dollarPositions(text, region)) {
      const name = matchedName(text, index);

      if (name === undefined || seen.has(name)) continue;
      seen.add(name);
      mentions.push({ name, index });
    }
  }

  return mentions;
}

/** One index where a `$` appears outside code and is not backslash-escaped. */
function* dollarPositions(
  text: string,
  region: { readonly start: number; readonly end: number },
): Generator<number> {
  let index = region.start;

  while (index < region.end) {
    if (text[index] !== "$") {
      index += 1;
      continue;
    }

    if (isEscaped(text, index)) {
      index += 1;
      continue;
    }

    yield index;
    index += 1;
  }
}

/** An odd number of immediately preceding backslashes escapes the character. */
function isEscaped(text: string, index: number): boolean {
  let backslashes = 0;

  for (
    let cursor = index - 1;
    cursor >= 0 && text[cursor] === "\\";
    cursor -= 1
  ) {
    backslashes += 1;
  }

  return backslashes % 2 === 1;
}

/**
 * The mention being typed at `caret`: the text from a `$` to the caret, or
 * `undefined` where {@link parseSkillMentions} could read no mention. The rules
 * are the same, with one difference: the name may be empty or still incomplete
 * (`$`, `$pdf-`). What follows the caret decides nothing, except for code.
 *
 * Text after an unclosed fence is code. An unclosed inline backtick is literal
 * text, so a token after it counts. The whole text decides both, because a
 * later backtick can close the span the caret is in.
 *
 * A client calls this on each key press. The token is checked before the scan
 * for code, so a caret outside a token costs one word.
 */
export function skillMentionAt(
  text: string,
  caret: number,
): SkillMentionToken | undefined {
  let start = caret;

  while (start > 0 && NAME_CHARACTER.test(text[start - 1])) start -= 1;
  const index = start - 1;

  if (text[index] !== "$" || isGluedToWord(text, index)) return undefined;
  const query = text.slice(start, caret);

  if (!canBecomeMention(query)) return undefined;

  if (isEscaped(text, index) || isCode(text, index)) return undefined;

  return { index, query };
}

/** Whether more characters at the end of `name` can still make a mention. */
function canBecomeMention(name: string): boolean {
  if (name === "") return true;

  // `$5` stays a quantity. A trailing hyphen needs one more character.
  return (
    HAS_LETTER.test(name) &&
    (isValidSkillName(name) || isValidSkillName(`${name}a`))
  );
}

function isCode(text: string, index: number): boolean {
  for (const region of scanCodeRegions(text)) {
    if (index < region.end) return index < region.start;
  }

  return true;
}

/** Whether the `$` at `index` is inside a word, as in `USD$pdf`. */
function isGluedToWord(text: string, index: number): boolean {
  return index > 0 && WORD_CHARACTER.test(text[index - 1]);
}

/**
 * The complete skill name introduced at `index`, or `undefined`.
 *
 * The maximal run of name characters is taken and then validated whole, so a
 * name is never matched as a prefix of a longer token: `$pdf2` is either the
 * skill `pdf2` or nothing, never `pdf` followed by a stray `2`. A trailing name
 * character that makes the run invalid (a trailing hyphen, a doubled hyphen)
 * therefore yields no mention rather than a shorter valid one.
 */
function matchedName(text: string, index: number): string | undefined {
  if (isGluedToWord(text, index)) return undefined;
  let end = index + 1;

  while (end < text.length && NAME_CHARACTER.test(text[end])) end += 1;

  // The name run stops at the first non-name character, which may still be a
  // word character (`$pdf_tools`): the token continues, so the mention does not.
  if (end < text.length && WORD_CHARACTER.test(text[end])) return undefined;
  const name = text.slice(index + 1, end);

  return isMentionableSkillName(name) ? name : undefined;
}

/**
 * A narrowing of the catalog's name grammar for MENTION purposes only: at
 * least one lowercase letter.
 *
 * The Agent Skills grammar permits an all-digit name, so `costs $5` would
 * otherwise name a skill and emit a `not_found` failure item into the
 * conversation — a spurious notice on ordinary prose about a quantity. The cost
 * of narrowing is that a package literally named `5` cannot be selected by
 * mention; it stays advertised and readable at `skill://5`, so nothing is
 * unreachable. A leading-digit name like `2fa` still matches, which is why the
 * rule is "contains a letter" rather than "starts with one".
 */
export function isMentionableSkillName(name: string): boolean {
  return isValidSkillName(name) && HAS_LETTER.test(name);
}

/**
 * The spans of `text` that are NOT code.
 *
 * Fenced blocks open on a line whose first non-space run is three or more
 * backticks or tildes and close on a line whose first non-space run is at least
 * as long, of the same character. Inline code opens on a run of N backticks and
 * closes on the next run of exactly N, so an inner run of a different length
 * stays part of the span.
 */
function* scanCodeRegions(
  text: string,
): Generator<{ readonly start: number; readonly end: number }> {
  const state: ScanState = { plainStart: 0, fence: undefined };
  const spanEnds = inlineSpanEnds(text);
  let cursor = 0;
  let lineEnd = 0;

  while (cursor < text.length) {
    // A line that holds many spans is measured once, not once per span.
    if (cursor >= lineEnd) lineEnd = nextLineEnd(text, cursor);
    const fenceMatch = fenceMarker(text, cursor, lineEnd);
    const kind = classifyLine(state, fenceMatch);

    if (kind === "opens-fence") {
      // Everything before this line is plain; the fence line onward is code.
      yield { start: state.plainStart, end: cursor };
      state.fence = fenceMatch;
      cursor = lineEnd;
      continue;
    }

    if (kind === "closes-fence") {
      state.fence = undefined;
      cursor = lineEnd;
      state.plainStart = cursor;
      continue;
    }

    const span =
      state.fence === undefined
        ? firstInlineSpan(spanEnds, cursor, lineEnd)
        : undefined;

    if (span !== undefined) {
      yield { start: state.plainStart, end: span.start };
      state.plainStart = span.end;
      cursor = span.end;
      continue;
    }

    cursor = lineEnd;
  }

  if (state.fence === undefined) {
    yield { start: state.plainStart, end: text.length };
  }
}

type ScanState = {
  plainStart: number;
  fence: { readonly marker: string; readonly length: number } | undefined;
};

/** What one line does to the fence state. */
function classifyLine(
  state: ScanState,
  fenceMatch: FenceMatch | undefined,
): "opens-fence" | "closes-fence" | "plain" {
  if (state.fence === undefined) {
    return fenceMatch === undefined ? "plain" : "opens-fence";
  }

  if (
    fenceMatch !== undefined &&
    fenceMatch.marker === state.fence.marker &&
    fenceMatch.length >= state.fence.length &&
    // A closing fence carries no info string. Treating ```` ```ts ```` as a
    // close would end the block early and hand the rest of the code to the
    // mention parser, which the spec excludes.
    fenceMatch.suffix.trim().length === 0
  ) {
    return "closes-fence";
  }

  return "plain";
}

function nextLineEnd(text: string, from: number): number {
  const newline = text.indexOf("\n", from);

  return newline < 0 ? text.length : newline + 1;
}

type FenceMatch = {
  readonly marker: string;
  readonly length: number;
  /** Whatever followed the marker: an info string on an opening fence. */
  readonly suffix: string;
};

/**
 * A fence marker after the line's leading whitespace. Sticky, so a long line is
 * matched in place and never copied.
 */
const FENCE_MARKER = /[^\S\n]*(`{3,}|~{3,})/uy;

/** The fence marker opening or closing a line, when that line is fence-shaped. */
function fenceMarker(
  text: string,
  lineStart: number,
  lineEnd: number,
): FenceMatch | undefined {
  FENCE_MARKER.lastIndex = lineStart;
  const match = FENCE_MARKER.exec(text);

  if (match === null) return undefined;

  return {
    marker: match[1][0],
    length: match[1].length,
    suffix: text.slice(lineStart + match[0].length, lineEnd),
  };
}

/**
 * The end of each complete inline code span, by the index of the backtick run
 * that opens it. A run closes on the next run of exactly its length, so one
 * pass finds every pair; a run without a partner is literal text and is absent.
 */
function inlineSpanEnds(text: string): ReadonlyMap<number, number> {
  const ends = new Map<number, number>();
  const openings = new Map<number, number>();

  for (const { 0: run, index } of text.matchAll(/`+/gu)) {
    const opening = openings.get(run.length);

    if (opening !== undefined) ends.set(opening, index + run.length);
    openings.set(run.length, index);
  }

  return ends;
}

/**
 * The first complete inline code span that opens in `[from, lineEnd)`,
 * or `undefined` when the line segment opens no complete span.
 *
 * Fence lines are handled by the caller, so a line-initial backtick run is not
 * mistaken for one here.
 */
function firstInlineSpan(
  spanEnds: ReadonlyMap<number, number>,
  from: number,
  lineEnd: number,
): { readonly start: number; readonly end: number } | undefined {
  for (let cursor = from; cursor < lineEnd; cursor += 1) {
    const end = spanEnds.get(cursor);

    if (end !== undefined) return { start: cursor, end };
  }

  return undefined;
}
