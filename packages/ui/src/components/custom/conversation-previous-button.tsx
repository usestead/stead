"use client";

import { ArrowUpIcon } from "lucide-react";
import { useCallback, useSyncExternalStore } from "react";
import { useStickToBottomContext } from "use-stick-to-bottom";

import { Button } from "@workspace/ui/components/button";

/** Where the target lands below the top edge, so this button does not cover it. */
const LANDING_OFFSET_PX = 64;

export type ConversationPreviousButtonProps = {
  /** Matches the rows to go to, such as the reader's own messages. */
  selector: string;
  /** The text of the button, which says what it goes to. */
  label: string;
};

/** The nearest matching row that starts above the visible area. */
function rowAbove(scroller: HTMLElement | null, selector: string) {
  if (scroller === null) return undefined;
  const { top } = scroller.getBoundingClientRect();

  return [...scroller.querySelectorAll<HTMLElement>(selector)]
    .filter((row) => row.getBoundingClientRect().top < top)
    .at(-1);
}

/** Goes to the nearest matching row above the view. */
function goToRowAbove(scroller: HTMLElement | null, selector: string) {
  const row = rowAbove(scroller, selector);

  if (scroller === null || row === undefined) return;
  scroller.scrollBy({
    top:
      row.getBoundingClientRect().top -
      scroller.getBoundingClientRect().top -
      LANDING_OFFSET_PX,
    behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ? "instant"
      : "smooth",
  });
}

function PreviousButton({ selector, label }: ConversationPreviousButtonProps) {
  const { scrollRef, stopScroll } = useStickToBottomContext();

  const subscribe = useCallback(
    (notify: () => void) => {
      const scroller = scrollRef.current;
      scroller?.addEventListener("scroll", notify, { passive: true });

      return () => scroller?.removeEventListener("scroll", notify);
    },
    [scrollRef],
  );

  const available = useSyncExternalStore(
    subscribe,
    () => rowAbove(scrollRef.current, selector) !== undefined,
    () => false,
  );

  if (!available) return null;

  return (
    <Button
      type="button"
      variant="outline"
      className="absolute top-4 left-1/2 -translate-x-1/2 rounded-full"
      onClick={() => {
        // The transcript must not follow its end while it moves up.
        stopScroll();
        goToRowAbove(scrollRef.current, selector);
      }}
    >
      <ArrowUpIcon aria-hidden="true" data-icon="inline-start" />
      {label}
    </Button>
  );
}

/**
 * Floating button at the top of a `Conversation` that goes up to the nearest
 * matching row, and with each further press to the one before it. It shows only
 * while the reader is away from the end and such a row starts above the view.
 * Render it inside a `Conversation`, beside `ConversationScrollButton`.
 *
 * @summary for going up to the previous message of one kind in a transcript
 */
export function ConversationPreviousButton(
  props: ConversationPreviousButtonProps,
) {
  const { isAtBottom } = useStickToBottomContext();

  // At the end there is nothing to measure, so a streaming reply costs nothing.
  return isAtBottom ? null : <PreviousButton {...props} />;
}
