"use client";

import * as React from "react";

import { cn } from "@workspace/ui/lib/utils";

/** A last path segment up to this many characters stays whole. */
const SEGMENT_LIMIT = 24;

/** Otherwise this many trailing characters stay, such as an extension. */
const TAIL_LENGTH = 12;

/** A shorter head is not worth an ellipsis: the text truncates at its end. */
const HEAD_MINIMUM = 3;

/**
 * Splits text into the head that gives way and the tail that stays visible:
 * the last path segment with its `/` when that segment is short, otherwise
 * the last few characters. Splits by code point, so a surrogate pair stays
 * whole. Text too short to split returns an empty head.
 */
export function splitMiddleEllipsis(text: string) {
  const chars = Array.from(text);
  // A trailing `/` belongs to the last segment, not its start.
  const slash = chars.lastIndexOf("/", chars.length - 2);
  const segment = chars.length - slash;

  const tailLength =
    slash > 0 && segment <= SEGMENT_LIMIT
      ? segment
      : Math.min(TAIL_LENGTH, Math.floor(chars.length / 2));

  const cut = chars.length - tailLength;

  if (cut < HEAD_MINIMUM) return { head: "", tail: text };

  return {
    head: chars.slice(0, cut).join(""),
    tail: chars.slice(cut).join(""),
  };
}

/**
 * Whether the text is wider than its line, re-measured when the line
 * resizes. Children's scroll widths sum to the whole text's width whether
 * it renders as one span or as head and tail. A line narrower than the
 * head's 1em minimum (such as a `sr-only` one) cannot show a head, so its
 * text stays one string.
 */
function useOverflow(text: string, splittable: boolean) {
  const ref = React.useRef<HTMLSpanElement>(null);
  const [overflow, setOverflow] = React.useState(false);

  React.useLayoutEffect(() => {
    const line = ref.current;

    if (line === null || !splittable) return;

    const measure = () => {
      const room = line.clientWidth;
      let width = 0;

      for (const child of line.children) width += child.scrollWidth;

      const fontSize = Number.parseFloat(getComputedStyle(line).fontSize);

      setOverflow(width > room && room >= fontSize);
    };

    measure();

    // Checked via `in` rather than `typeof ResizeObserver` so this stays a
    // property lookup, not a narrowing typeof on an unparsed value.
    const observer =
      "ResizeObserver" in globalThis ? new ResizeObserver(measure) : null;

    observer?.observe(line);

    return () => observer?.disconnect();
  }, [text, splittable]);

  return { ref, overflow: splittable && overflow };
}

const lineClassName = "overflow-hidden text-ellipsis whitespace-pre";

/**
 * MiddleEllipsis shows one line of text that, when it does not fit, gives
 * way in the middle instead of at its end: `/home/leo/pro…/page.tsx`, so the
 * part that tells similar names apart (a file name, a branch's last segment,
 * an extension) stays readable. The head keeps room for its ellipsis; only
 * in a box narrower than the tail does the tail itself truncate at its end.
 *
 * Text that fits renders as one plain span. Only overflowing text splits
 * into head and tail spans, so a text query for the whole string matches
 * only while it fits; `textContent` and selection always read all of it.
 * Before the first measurement (server render, no layout) the text
 * truncates at its end.
 *
 * It inherits font and color from its parent; the parent needs `min-w-0` (or
 * a fixed width) inside a flex row. Set `title` or a tooltip on the parent
 * when the hidden part matters.
 *
 * @summary for a path, file name, or branch that truncates in the middle
 */
function MiddleEllipsis({
  text,
  className,
}: {
  text: string;
  className?: string;
}) {
  const { head, tail } = splitMiddleEllipsis(text);
  const { ref, overflow } = useOverflow(text, head !== "");

  return (
    <span
      ref={ref}
      data-slot="middle-ellipsis"
      className={cn("flex min-w-0", className)}
    >
      {overflow ? (
        <>
          <span className={cn("min-w-[1em]", lineClassName)}>{head}</span>
          <span
            className={cn("max-w-[calc(100%-1em)] shrink-0", lineClassName)}
          >
            {tail}
          </span>
        </>
      ) : (
        <span className={cn("min-w-0", lineClassName)}>{text}</span>
      )}
    </span>
  );
}

export { MiddleEllipsis };
