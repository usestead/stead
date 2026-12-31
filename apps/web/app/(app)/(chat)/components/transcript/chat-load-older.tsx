"use client";

import { memo, useEffect, useLayoutEffect, useRef } from "react";
import type { RefObject } from "react";
import { Spinner } from "@workspace/ui/components/spinner";
import {
  useStickToBottomContext,
  type StickToBottomState,
} from "use-stick-to-bottom";
import { useLatestRef } from "@/lib/hooks/use-latest-ref";
import { CHAT_SCROLLER_SELECTOR } from "@/lib/services/chat/prehydration-pin";

/** The older pages of a Chat, as the transcript loads them. */
export type OlderHistory = {
  hasOlder: boolean;
  /** An older page is on its way. */
  isLoading: boolean;
  /** When the history was last read, in epoch milliseconds. A read can bring no
   *  new oldest message: a page ends by size, so the pages read again can cover
   *  fewer rows than the transcript shows. */
  loadedAt: number;
  /** Asks for the next older page. The request stays open through a refetch. */
  load: () => void;
};

/** Start fetching an older page while the reader is still this many pixels away
 *  from the loaded history's top, so scrolling up feels endless instead of
 *  hitting an edge and waiting. */
const PREFETCH_MARGIN_PX = 800;

/**
 * Moves the transcript's scroll position through the stick-to-bottom
 * library's `scrollTop` setter — the only supported way in, because that
 * setter also records the write as programmatic (`ignoreScrollToTop`), so the
 * library's scroll handler cannot misread it as reader input and unlock the
 * bottom stick. It is written here, as a plain function over the library's own
 * mutable state object, because that object is not a render value: both call
 * sites below write it from an effect or a ResizeObserver callback, never
 * during render.
 */
function scrollTranscriptTo(
  state: StickToBottomState,
  scrollTop: number,
): void {
  state.scrollTop = scrollTop;
}

/** Native scroll anchoring fights the manual anchor math below — keep it off. */
function useDisableScrollAnchoring(scrollRef: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const scroller = scrollRef.current;

    if (scroller) scroller.style.overflowAnchor = "none";
  }, [scrollRef]);
}

/** Fixed height whether or not the spinner shows, so toggling the loading
 * state cannot shift the layout the anchor math (`usePrependScrollAnchor`)
 * just measured. */
function LoadOlderSentinel({
  sentinelRef,
  isLoading,
}: {
  sentinelRef: RefObject<HTMLDivElement | null>;
  isLoading: boolean;
}) {
  return (
    <div
      ref={sentinelRef}
      data-testid="chat-load-older"
      // The muted ink lives on the sentinel: the Spinner draws in
      // `currentColor` and owns its own colour.
      className="flex h-8 items-center justify-center text-muted-foreground"
    >
      {isLoading && <Spinner aria-label="Loading older messages" />}
    </div>
  );
}

/**
 * Pins the scroller to the bottom BEFORE the first paint (see the component
 * JSDoc: the library's own initial scroll runs deferred, painting at least
 * one top-anchored frame first on client-side navigation).
 */
function usePrePaintBottomPin(oldestMessageKey: string | null) {
  const pinnedRef = useRef(false);
  useLayoutEffect(() => {
    if (pinnedRef.current) return;
    // React owns scroll positioning from here — retire the SSR inline pin
    // (covers only the pre-hydration frames; see prehydration-pin.ts).
    window.__steadChatPinStop?.();

    // Reader already left the bottom during the pre-hydration window —
    // honor that escape instead of yanking them back to newest.
    if (window.__steadChatPinEscaped) {
      window.__steadChatPinEscaped = undefined;
      pinnedRef.current = true;

      return;
    }

    // Pin on the FIRST commit that has transcript content, before it paints.
    // On a hard reload that is the hydration commit; on client-side
    // navigation the remounted transcript's first content commit — which the
    // library only chases via a deferred scrollToBottom, painting frames at
    // the TOP of the chat first.
    if (oldestMessageKey === null) return;

    // The DOM is queried directly (same selector as prehydration-pin.ts):
    // in this commit the library's scrollRef is NOT attached yet — child
    // layout effects run before ancestor host refs attach — while the node
    // itself is committed and fully laid out. For the same reason the raw
    // scrollTop write cannot be misread as user scrolling (no listener yet),
    // and on the paths where one IS attached, a downward scroll never
    // mutates the escaped-from-lock gate. The overflow style is the exact
    // one the library applies; pre-attachment the scroller still has the
    // SSR default ("visible"), under which scrollTop writes silently no-op.
    const scroller = document.querySelector<HTMLElement>(
      CHAT_SCROLLER_SELECTOR,
    );

    if (!scroller) return;

    if (getComputedStyle(scroller).overflow === "visible") {
      scroller.style.overflow = "auto";
    }

    scroller.scrollTop = scroller.scrollHeight;
    pinnedRef.current = true;
  }, [oldestMessageKey]);
}

/**
 * Re-pins to the bottom synchronously when the content resizes while stuck.
 * The library chases growth from its own ResizeObserver via a
 * requestAnimationFrame-deferred scrollToBottom, so every growth at the
 * bottom paints ONE frame off-bottom first — the flash seen right after
 * mount, when async code highlighting and collapsibles settle their heights.
 * ResizeObserver callbacks run before paint, so this write lands in the same
 * frame as the growth. The library's `scrollTop` setter records the write as
 * programmatic (`ignoreScrollToTop`), so its scroll handler cannot misread
 * it as reader input; a reader who scrolled away is left alone via the same
 * gate the library uses, and a reader selecting text in the transcript is
 * not yanked mid-drag (the library's own loop pauses for that too — its
 * mouse-down check is module-private, so this checks the selection alone
 * and degrades to the library's one-frame-late catch-up while it lingers).
 */
function useSyncStickOnResize(
  contentRef: RefObject<HTMLElement | null>,
  state: StickToBottomState,
) {
  useEffect(() => {
    const content = contentRef.current;

    if (!content) return;

    const observer = new ResizeObserver(() => {
      if (!state.isAtBottom || state.escapedFromLock) return;
      const selection = document.getSelection();

      if (
        selection &&
        !selection.isCollapsed &&
        selection.rangeCount > 0 &&
        selection.getRangeAt(0).intersectsNode(content)
      ) {
        return;
      }

      scrollTranscriptTo(state, state.targetScrollTop);
    });

    observer.observe(content);

    return () => observer.disconnect();
  }, [contentRef, state]);
}

// dataset comparison instead of an attribute selector: keys need no escaping,
// and jsdom lacks CSS.escape.
function findMessageElement(
  content: HTMLElement | null,
  key: string,
): HTMLElement | null {
  if (!content) return null;

  return (
    [...content.querySelectorAll<HTMLElement>("[data-message-key]")].find(
      (element) => element.dataset.messageKey === key,
    ) ?? null
  );
}

type AnchorEntry = { key: string; element: HTMLElement; offsetTop: number };

// The previously-cached entry's element is still mounted after a prepend
// (React keys are stable) — reuse the cached handle when its key matches,
// only falling back to a full DOM scan when the target key changed.
function resolveAnchorElement(
  content: HTMLElement | null,
  cached: AnchorEntry | null,
  key: string,
): HTMLElement | null {
  if (cached?.key === key && cached.element.isConnected) return cached.element;

  return findMessageElement(content, key);
}

/** The anchor entry `usePrependScrollAnchor` should remember for next time —
 *  a pure derivation, split out from the effect's scrollTop compensation. */
function nextAnchorEntry(
  content: HTMLElement | null,
  cached: AnchorEntry | null,
  oldestMessageKey: string | null,
): AnchorEntry | null {
  if (oldestMessageKey === null) return null;
  const element = resolveAnchorElement(content, cached, oldestMessageKey);

  return element
    ? { key: oldestMessageKey, element, offsetTop: element.offsetTop }
    : null;
}

/**
 * Prepending an older page grows the content ABOVE the viewport, which the
 * library only compensates when stuck to the bottom — from the reader's
 * position it would shove the transcript down by a full page. Tracks the
 * previously-oldest message's element (by `data-message-key`) and shifts
 * scrollTop by exactly how far the prepend pushed that element, before the
 * browser paints.
 */
function usePrependScrollAnchor({
  contentRef,
  oldestMessageKey,
  state,
}: {
  contentRef: RefObject<HTMLElement | null>;
  oldestMessageKey: string | null;
  state: StickToBottomState;
}) {
  const anchorRef = useRef<AnchorEntry | null>(null);
  useLayoutEffect(() => {
    const content = contentRef.current;
    const previous = anchorRef.current;

    if (
      previous &&
      oldestMessageKey !== null &&
      previous.key !== oldestMessageKey &&
      // The bottom lock itself, not the context's `isAtBottom`: that one is also
      // true near the bottom, and content that fits the screen always is, so a
      // `#msg-N` target would leave the view.
      !state.isAtBottom
    ) {
      const element = resolveAnchorElement(content, previous, previous.key);

      if (element) {
        scrollTranscriptTo(
          state,
          state.scrollTop + (element.offsetTop - previous.offsetTop),
        );
      }
    }

    anchorRef.current = nextAnchorEntry(content, previous, oldestMessageKey);
  });
}

/**
 * Loads an older page once the sentinel enters the prefetch band above the
 * viewport, gated on `escapedFromLock` — "escaped from the bottom lock", not
 * a geometry check, so load-triggered layout shifts cannot self-fire it (see
 * the component JSDoc for who sets it). Recreated when the reader escapes, when
 * the oldest message changes, and after each read: observe() always reports the
 * current intersection, so a transcript too short to scroll the sentinel into the
 * band still loads, and a reader parked near the top chain-loads page after page
 * without needing to move again, also past a page without a new message. While a
 * reply streams, the transcript takes no loaded row, so only a new oldest message
 * starts the next load: a reader at the top would otherwise pull in the whole Chat
 * unseen.
 */
function useLoadOlderOnScroll({
  sentinelRef,
  scrollRef,
  load,
  enabled,
  armedFor,
}: {
  sentinelRef: RefObject<HTMLDivElement | null>;
  scrollRef: RefObject<HTMLElement | null>;
  load: () => void;
  /** Older rows exist and the reader left the bottom. */
  enabled: boolean;
  /** Each new value lets a reader who stayed near the top load again. */
  armedFor: string;
}) {
  const loadRef = useLatestRef(load);

  useEffect(() => {
    const sentinel = sentinelRef.current;
    const scroller = scrollRef.current;

    if (!sentinel || !scroller || !enabled) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) loadRef.current();
      },
      { root: scroller, rootMargin: `${PREFETCH_MARGIN_PX}px 0px 0px 0px` },
    );

    observer.observe(sentinel);

    return () => observer.disconnect();
  }, [scrollRef, sentinelRef, enabled, armedFor, loadRef]);
}

/**
 * Loads older pages while the transcript does not fill its viewport, which
 * leaves nothing to scroll: a page also ends by size, so it can hold one long
 * reply that folds into a few lines. One load for each read, so a failed load does
 * not repeat, and a page without a new message does not stop the next one.
 */
function useFillViewport({
  contentRef,
  scrollRef,
  load,
  enabled,
  loadedAt,
}: {
  contentRef: RefObject<HTMLElement | null>;
  scrollRef: RefObject<HTMLElement | null>;
  load: () => void;
  /** Older rows exist, and the transcript can take them now. */
  enabled: boolean;
  loadedAt: number;
}) {
  const requestedAtRef = useRef(0);

  useEffect(() => {
    const content = contentRef.current;
    const scroller = scrollRef.current;

    if (!content || !scroller || !enabled) return;

    // Reports once at the start, then whenever either box changes its size.
    const observer = new ResizeObserver(() => {
      const { clientHeight, scrollHeight } = scroller;

      if (clientHeight === 0 || scrollHeight > clientHeight) return;

      if (requestedAtRef.current === loadedAt) return;
      requestedAtRef.current = loadedAt;
      load();
    });

    observer.observe(content);
    observer.observe(scroller);

    return () => observer.disconnect();
  }, [contentRef, scrollRef, enabled, loadedAt, load]);
}

/**
 * Endless upward history loading (#187). Renders a sentinel above the oldest
 * loaded message; when the reader scrolls it into a prefetch band above the
 * viewport, the next (strictly older) page is requested. Must live inside a
 * `Conversation` — it reads the scroller and stick-to-bottom state from
 * use-stick-to-bottom's context.
 *
 * Four scroll-physics duties beyond triggering the fetch:
 *
 * - The mount layout effect pins the scroller to the bottom BEFORE the first
 *   paint. The library's own initial scroll runs from its ResizeObserver
 *   callback via a deferred scrollToBottom, which paints at least one frame
 *   at the TOP of the loaded window first — visible as a flash on
 *   client-side navigation, where the whole transcript mounts in one commit.
 * - A ResizeObserver re-pins synchronously on every later content growth
 *   while stuck to the bottom: the library's catch-up is rAF-deferred, so
 *   without it each growth (async code highlighting settling right after
 *   mount, streaming) paints one off-bottom frame first.
 * - The `escapedFromLock` gate means "escaped from the bottom lock", so a
 *   load fires only once something deliberately left the bottom. The library
 *   sets it from user input (an upward wheel/scroll or a text selection),
 *   never from mount, hydration, resize catch-up, or animation frames. The
 *   one programmatic setter is a `#msg-N` open: `useTargetScroll`
 *   (chat-transcript.tsx) calls `stopScroll()` at mount with no reader
 *   input. When its window is short, that fires a load, and the re-anchor
 *   below holds the target in place. Geometry-based
 *   gates (`isAtBottom`, viewport math) all have windows during load where
 *   deferred markdown popping in makes the page momentarily look
 *   "scrolled up" and self-fires a fetch. `useFillViewport` is the one
 *   exception, for a transcript with nothing to scroll.
 * - Prepending an older page grows the content ABOVE the viewport, which the
 *   library only compensates when stuck to the bottom — from the reader's
 *   position it would shove the transcript down by a full page. The layout
 *   effect re-anchors: it tracks the previously-oldest message's element (by
 *   `data-message-key`) and shifts scrollTop by exactly how far the prepend
 *   pushed that element, before the browser paints. Native scroll anchoring
 *   is turned off so engines that support it can't fight the manual math.
 *
 * memo: the parent re-renders on every streamed token; all props are
 * stable across those commits, so memo skips this whole component (and its
 * per-commit anchor measurement) during streaming.
 */
export const ChatLoadOlder = memo(function ChatLoadOlder({
  history,
  rowsWaiting,
  streaming,
  oldestMessageKey,
}: {
  history: OlderHistory;
  /** Loaded rows are still on their way to the transcript, so it asks for no more
   *  and keeps its place above them. */
  rowsWaiting: boolean;
  /** A reply is on its way, so the transcript takes no stored rows yet. */
  streaming: boolean;
  oldestMessageKey: string | null;
}) {
  const { contentRef, scrollRef, escapedFromLock, state } =
    useStickToBottomContext();

  const { hasOlder, isLoading, loadedAt, load } = history;
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  useDisableScrollAnchoring(scrollRef);
  usePrePaintBottomPin(oldestMessageKey);
  useSyncStickOnResize(contentRef, state);
  usePrependScrollAnchor({ contentRef, oldestMessageKey, state });
  useLoadOlderOnScroll({
    sentinelRef,
    scrollRef,
    load,
    enabled: hasOlder && escapedFromLock && !rowsWaiting,
    armedFor: `${streaming ? "streaming" : loadedAt} ${oldestMessageKey}`,
  });
  useFillViewport({
    contentRef,
    scrollRef,
    load,
    enabled: hasOlder && !streaming && !rowsWaiting,
    loadedAt,
  });

  // TODO(#187): when the walk exhausts (hasOlder flips false at the chat's
  // first message) this box unmounts and the transcript shifts up by its
  // 32px, uncompensated — a one-time nudge at the very top of history.
  // Reserve the box once loaded-at-least-once if it ever grates.
  if (!hasOlder && !rowsWaiting) return null;
  const busy = isLoading || rowsWaiting;

  return <LoadOlderSentinel sentinelRef={sentinelRef} isLoading={busy} />;
});
