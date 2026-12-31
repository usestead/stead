import { describe, expect, it, vi } from "vitest";

import { paginateAllMessages } from "./paginate-messages";
import type { ChatMessageResponse } from "./history";

// A message with just the fields the paginator reads (seq); id encodes order.
// SAFETY: this fixture deliberately omits every other required
// `ChatMessageResponse` field — the paginator under test reads only `seq`
// (see `paginate-messages.ts`) — so `as never` opts out of the full-shape
// check for a value that is intentionally partial.
const m = (seq: number): ChatMessageResponse =>
  ({ id: `m${seq}`, seq }) as never;

// A page of `n` messages ending at seq `endSeq` (ascending, oldest-first).
const page = (endSeq: number, n: number) =>
  Array.from({ length: n }, (_, i) => m(endSeq - n + 1 + i));

describe("paginateAllMessages", () => {
  it("one page that is the whole chat → one fetch, all rows", async () => {
    const fetchPage = vi
      .fn()
      .mockResolvedValue({ messages: page(3, 3), hasOlder: false });

    const all = await paginateAllMessages(fetchPage);
    expect(all.map((x) => x.seq)).toEqual([1, 2, 3]);
    expect(fetchPage).toHaveBeenCalledTimes(1);
    expect(fetchPage).toHaveBeenCalledWith(undefined);
  });

  it("walks past a short page while older messages exist, oldest→newest", async () => {
    // The newest page ended by size: three rows, and more below.
    const fetchPage = vi
      .fn()
      .mockResolvedValueOnce({ messages: page(200, 3), hasOlder: true })
      .mockResolvedValueOnce({ messages: page(197, 197), hasOlder: false });

    const all = await paginateAllMessages(fetchPage);
    expect(all.map((x) => x.seq)).toEqual(page(200, 200).map((x) => x.seq));
    // The second call reads strictly older than the oldest row of page 1.
    expect(fetchPage).toHaveBeenNthCalledWith(2, 198);
  });

  it("empty first page → []", async () => {
    const fetchPage = vi
      .fn()
      .mockResolvedValue({ messages: [], hasOlder: false });

    expect(await paginateAllMessages(fetchPage)).toEqual([]);
    expect(fetchPage).toHaveBeenCalledTimes(1);
  });

  it("reads a very long chat to its start", async () => {
    let endSeq = 30_000;

    const fetchPage = vi.fn().mockImplementation(() => {
      const messages = page(endSeq, 1000);
      endSeq -= 1000;

      return Promise.resolve({ messages, hasOlder: endSeq > 0 });
    });

    const all = await paginateAllMessages(fetchPage);
    expect(fetchPage).toHaveBeenCalledTimes(30);
    expect(all).toHaveLength(30_000);
    expect(all[0]?.seq).toBe(1);
  });

  it("rejects when a page cannot load, so no caller sees a part of the chat", async () => {
    const fetchPage = vi
      .fn()
      .mockResolvedValueOnce({ messages: page(200, 3), hasOlder: true })
      .mockRejectedValueOnce(new Error("offline"));

    await expect(paginateAllMessages(fetchPage)).rejects.toThrow("offline");
  });

  it("stops if the cursor does not advance, without a duplicate page", async () => {
    const fetchPage = vi
      .fn()
      .mockResolvedValue({ messages: page(200, 100), hasOlder: true });

    const all = await paginateAllMessages(fetchPage);
    expect(fetchPage).toHaveBeenCalledTimes(2);
    expect(all.map((x) => x.seq)).toEqual(page(200, 100).map((x) => x.seq));
  });
});
