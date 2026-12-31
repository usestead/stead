import { startTransition, useEffect, useState } from "react";

import type { UIMessage } from "ai";

/** The rows that one step adds: a turn, so a step seldom holds two replies. */
const ROWS_PER_STEP = 2;

/**
 * How many of the oldest messages the transcript does not show yet. An older page
 * holds up to 40 messages, and drawing them in one go blocks the browser for most
 * of a second. The rows nearest to the reader come first, a few in each step, and
 * the browser can paint and take input between two steps.
 *
 * Only messages before the oldest one shown wait: a new message at the end, and a
 * history that no longer has that oldest one, show at once.
 */
export function useGradualPrepend(messages: ReadonlyArray<UIMessage>): number {
  const [oldestShownId, setOldestShownId] = useState(messages[0]?.id);
  const found = messages.findIndex(({ id }) => id === oldestShownId);
  const waiting = Math.max(found, 0);

  const nextId = messages[Math.max(waiting - ROWS_PER_STEP, 0)]?.id;

  useEffect(() => {
    if (nextId === oldestShownId) return;
    startTransition(() => setOldestShownId(nextId));
  }, [nextId, oldestShownId]);

  return waiting;
}
