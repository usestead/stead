"use client";

import * as React from "react";

const ELLIPSIS = "…";

/** What the text names, which decides where it may be cut. */
export type MiddleEllipsisKind = "path" | "file" | "branch";

/**
 * The most characters a shortened form keeps. No line shows more, and the
 * bound keeps a pasted path of any length from building a quadratic number
 * of characters on every keystroke and resize.
 */
const KEPT_LIMIT = 512;

/** How many characters each shorter cut keeps: one fewer than `count`, or
 *  `KEPT_LIMIT`, down to 0. */
function shorterCounts(count: number) {
  const longest = Math.min(count, KEPT_LIMIT + 1);

  return Array.from({ length: longest }, (_, index) => longest - 1 - index);
}

/** Cuts of `text` keeping its start and end, longest first; the start gets
 *  the extra character when the kept count is odd. */
function characterCuts(text: string, before = "", after = "") {
  const chars = Array.from(text);

  return shorterCounts(chars.length).map((kept) => {
    const front = chars.slice(0, Math.ceil(kept / 2)).join("");
    const back = chars.slice(chars.length - Math.floor(kept / 2)).join("");

    return `${before}${front}${ELLIPSIS}${back}${after}`;
  });
}

/**
 * `parts.slice(start).join(separator)` for each `start` from 1, longest
 * first, skipping tails longer than `KEPT_LIMIT`. Built from the end, so the
 * work stays linear in the kept length.
 */
function keptTails(parts: Array<string>, separator: string) {
  const tails: Array<string> = [];
  let tail = "";

  for (let index = parts.length - 1; index >= 1; index--) {
    tail =
      index === parts.length - 1
        ? parts[index]!
        : `${parts[index]}${separator}${tail}`;

    if (tail.length > KEPT_LIMIT) break;
    tails.push(tail);
  }

  return tails.reverse();
}

/** A file name keeps its extension; the cut falls inside its stem. */
function fileCandidates(name: string) {
  const extension = /\.[^./\s]{1,10}$/u.exec(name)?.[0] ?? "";
  const stem = name.slice(0, name.length - extension.length);

  return stem === "" ? characterCuts(name) : characterCuts(stem, "", extension);
}

/**
 * A path keeps its root (`/home`, `~`, `github.com`, `machine://host`) and
 * drops whole folders after it, then keeps only its last segment.
 */
function pathCandidates(text: string) {
  const trailing = text.length > 1 && text.endsWith("/") ? "/" : "";

  const body = text.slice(0, text.length - trailing.length);

  const root =
    /^[a-z][\w+.-]*:\/\/[^/]*/iu.exec(body)?.[0] ?? /^\/?[^/]*/u.exec(body)![0];

  const segments = body.slice(root.length).split("/").slice(1);

  if (segments.length === 0) return fileCandidates(text);

  const last = `${segments.at(-1)}${trailing}`;

  const dropped =
    root.length > KEPT_LIMIT
      ? []
      : keptTails(segments, "/").map(
          (tail) => `${root}/${ELLIPSIS}/${tail}${trailing}`,
        );

  return [...dropped, `${ELLIPSIS}/${last}`, ...fileCandidates(last)];
}

/**
 * A branch keeps its prefix up to the first `/` (or its first word) and
 * drops whole words after it, so a cut always lands on `/`, `-`, or `_`.
 * Past that, the prefix shortens, then the last word.
 */
function branchCandidates(text: string) {
  const slash = text.indexOf("/");

  const prefix =
    slash === -1 ? /^[^_-]*/u.exec(text)![0] : text.slice(0, slash + 1);

  const words = text.slice(prefix.length).split(/(?=[/_-])/u);
  const last = words.at(-1) ?? "";
  const prefixChars = Array.from(prefix);
  const lastChars = Array.from(last);

  const dropped =
    prefix.length > KEPT_LIMIT
      ? []
      : keptTails(words, "").map((tail) => `${prefix}${ELLIPSIS}${tail}`);

  const prefixCuts =
    last.length > KEPT_LIMIT
      ? []
      : shorterCounts(prefixChars.length).map(
          (kept) => `${prefixChars.slice(0, kept).join("")}${ELLIPSIS}${last}`,
        );

  return [
    ...dropped,
    ...prefixCuts,
    ...shorterCounts(lastChars.length).map(
      (kept) =>
        `${ELLIPSIS}${lastChars.slice(lastChars.length - kept).join("")}`,
    ),
  ];
}

/**
 * The shortened forms of `text`, most complete first. Each cut lands where
 * the kind's own structure breaks: between folders, inside a file name's
 * stem, between a branch's words.
 */
export function middleEllipsisCandidates(
  text: string,
  kind: MiddleEllipsisKind,
) {
  if (kind === "path") return pathCandidates(text);

  if (kind === "file") return fileCandidates(text);

  return branchCandidates(text);
}

let measuringContext: CanvasRenderingContext2D | null | undefined;

/** Measures strings in `element`'s font. Use it before anything else can
 *  change the shared context's font. */
function textMeasurer(element: HTMLElement) {
  measuringContext ??= document.createElement("canvas").getContext("2d");

  if (measuringContext === null) return null;

  const context = measuringContext;
  const style = getComputedStyle(element);

  context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  context.letterSpacing = style.letterSpacing;

  return (value: string) => context.measureText(value).width;
}

/**
 * In a copy whose selection reaches a shortened line, puts the line's whole
 * text where its visible form was. A selection of part of the visible form
 * copies that part as shown.
 */
function copyWholeText(event: ClipboardEvent) {
  const selection = document.getSelection();

  if (
    selection === null ||
    selection.isCollapsed ||
    event.clipboardData === null
  )
    return;

  const selected = selection.toString();
  let copied = selected;

  for (const line of document.querySelectorAll<HTMLElement>(
    "[data-slot=middle-ellipsis][data-shortened]",
  )) {
    const shown = line.firstElementChild?.textContent ?? "";

    if (shown !== "" && selection.containsNode(line, true))
      copied = copied.replace(shown, line.dataset.text ?? shown);
  }

  if (copied === selected) return;

  event.clipboardData.setData("text/plain", copied);
  event.preventDefault();
}

let copyListening = false;

/** Installs `copyWholeText` once for the document's lifetime. */
function listenForCopies() {
  if (copyListening) return;

  document.addEventListener("copy", copyWholeText);
  copyListening = true;
}

/**
 * The longest form of `text` that fits its line, re-chosen when the line
 * resizes or the page's fonts finish loading. Without layout (server render,
 * no `ResizeObserver`) it is the whole text, which CSS truncates at its end.
 */
function useFittedText(text: string, kind: MiddleEllipsisKind) {
  const lineRef = React.useRef<HTMLSpanElement>(null);
  const shownRef = React.useRef<HTMLSpanElement>(null);
  const [fitted, setFitted] = React.useState({ text, shown: text });

  React.useLayoutEffect(() => {
    const line = lineRef.current;
    const shown = shownRef.current;

    if (line === null || shown === null || !("ResizeObserver" in globalThis))
      return;

    listenForCopies();

    const fit = () => {
      const measure = textMeasurer(shown);
      const room = line.getBoundingClientRect().width;

      if (measure === null || measure(text) <= room) {
        setFitted({ text, shown: text });

        return;
      }

      const candidates = middleEllipsisCandidates(text, kind);

      const best =
        candidates.find((candidate) => measure(candidate) <= room) ??
        candidates.at(-1) ??
        text;

      setFitted({ text, shown: best });
    };

    fit();

    const observer = new ResizeObserver(fit);

    observer.observe(line);
    void document.fonts.ready.then(fit);

    return () => observer.disconnect();
  }, [text, kind]);

  return {
    lineRef,
    shownRef,
    shown: fitted.text === text ? fitted.shown : text,
  };
}

/**
 * MiddleEllipsis shows a path, file name, or branch on one line. When it does
 * not fit, it drops the middle where the kind allows a cut and keeps the part
 * that tells similar names apart: `/home/leo/…/components/checkout-row.tsx`,
 * `Screenshot 20…checkout tree.png`, `stead/…-layout-0192`.
 *
 * The shortened form is one string measured against the line, so there is no
 * gap beside the ellipsis. The line keeps the whole text's width as its
 * natural size, so a parent that fits its content does not shrink with the
 * shortened form. A shortened line keeps the whole text for assistive
 * technology and text queries, and a copy that selects the visible form
 * copies the whole text.
 *
 * It inherits font and color from its parent; the parent needs `min-w-0` (or
 * a fixed width) inside a flex row.
 *
 * @summary for a path, file name, or branch that truncates in the middle
 */
function MiddleEllipsis({
  text,
  kind,
}: {
  /** The whole text; shown as is when it fits, and kept for assistive
   *  technology when it does not. */
  text: string;
  /** What the text names, which decides where it may be cut. */
  kind: MiddleEllipsisKind;
}) {
  const { lineRef, shownRef, shown } = useFittedText(text, kind);
  const shortened = shown !== text;

  return (
    <span
      ref={lineRef}
      data-slot="middle-ellipsis"
      data-text={text}
      data-shortened={shortened || undefined}
      className="grid min-w-0 after:invisible after:col-start-1 after:row-start-1 after:h-0 after:min-w-0 after:overflow-hidden after:whitespace-pre after:content-[attr(data-text)]"
    >
      <span
        ref={shownRef}
        aria-hidden={shortened || undefined}
        className="col-start-1 row-start-1 min-w-0 overflow-hidden text-ellipsis whitespace-pre"
      >
        {shown}
      </span>
      {shortened ? <span className="sr-only select-none">{text}</span> : null}
    </span>
  );
}

export { MiddleEllipsis };
