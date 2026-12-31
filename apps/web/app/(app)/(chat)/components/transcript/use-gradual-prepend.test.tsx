// @vitest-environment jsdom
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import type { UIMessage } from "ai";
import { afterEach, describe, expect, it } from "vitest";

import { useGradualPrepend } from "./use-gradual-prepend";

const messages = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, at): UIMessage => ({
    id: `m-${from + at}`,
    role: "user",
    parts: [],
  }));

/** Renders the hook, and records how many rows each render left waiting. */
function renderPrepend(initial: Array<UIMessage>) {
  const waiting: Array<number> = [];

  const { rerender } = renderHook(
    (shown: Array<UIMessage>) => {
      waiting.push(useGradualPrepend(shown));
    },
    { initialProps: initial },
  );

  return {
    waiting,
    show: (next: Array<UIMessage>) => {
      waiting.length = 0;
      rerender(next);
    },
  };
}

afterEach(cleanup);

describe("useGradualPrepend", () => {
  it("shows the messages that a Chat opens with at once", () => {
    expect(renderPrepend(messages(10, 50)).waiting).toEqual([0]);
  });

  it("adds an older page a few rows at a time, the nearest first", async () => {
    const t = renderPrepend(messages(6, 10));

    t.show(messages(1, 10));

    await waitFor(() => expect(t.waiting.at(-1)).toBe(0));
    expect(t.waiting).toEqual([5, 3, 1, 0]);
  });

  it("shows a new message at once, also while older ones wait", () => {
    const t = renderPrepend(messages(6, 10));

    t.show(messages(6, 11));
    expect(t.waiting).toEqual([0]);

    t.show(messages(2, 12));
    // The four older ones wait; the new last one is not among them.
    expect(t.waiting[0]).toBe(4);
  });

  it("shows everything when the oldest message shown is gone", () => {
    const t = renderPrepend(messages(6, 10));

    t.show(messages(20, 30));
    expect(t.waiting.every((count) => count === 0)).toBe(true);
  });

  it("starts from the new oldest message after that", async () => {
    const t = renderPrepend(messages(6, 10));

    t.show(messages(20, 30));
    t.show(messages(17, 30));

    await waitFor(() => expect(t.waiting.at(-1)).toBe(0));
    expect(t.waiting).toEqual([3, 1, 0]);
  });
});
