import { describe, expect, it } from "vitest";

import { droppedRelay } from "./context-part-fixtures";
import {
  droppedMessagesAtTurnEnds,
  groupDroppedMessages,
} from "./dropped-messages";

const relay = { ...droppedRelay, runId: "run-1", messageId: "host" };

const rows = [
  { id: "earlier", inReplyTo: null, usage: null },
  { id: "host", inReplyTo: null, usage: null },
  { id: "reply", inReplyTo: "host", usage: null },
];

describe("groupDroppedMessages", () => {
  it("places a dropped message on the message of its Run, or on the reply", () => {
    expect(groupDroppedMessages([relay], rows)).toEqual([
      { rowId: "host", items: [relay] },
    ]);
    expect(groupDroppedMessages([relay], rows.slice(2))).toEqual([
      { rowId: "reply", items: [relay] },
    ]);
    expect(groupDroppedMessages([relay], rows.slice(0, 1))).toEqual([]);
  });

  it("places it on the last reply of the Run when no loaded row is its message", () => {
    const { runId } = droppedRelay;
    const moved = { ...droppedRelay, messageId: "monitor-notice" };
    const written = { inReplyTo: "host", usage: { runId } };

    const loaded = [
      { id: "host", inReplyTo: null, usage: null },
      { ...written, id: "first" },
      { ...written, id: "last" },
      { id: "next", inReplyTo: null, usage: null },
    ];

    expect(groupDroppedMessages([moved], loaded)).toEqual([
      { rowId: "last", items: [moved] },
    ]);
    // The newer page then holds the message of the Run.
    expect(
      groupDroppedMessages(
        [moved, { ...moved }],
        [...loaded, { id: "monitor-notice", inReplyTo: null, usage: null }],
      ),
    ).toEqual([{ rowId: "monitor-notice", items: [moved] }]);
  });

  it("keeps one of each Run and kind", () => {
    const notice = { ...relay, kind: "failure" as const };
    const later = { ...notice, runId: "run-2" };

    expect(
      groupDroppedMessages(
        [relay, notice, { ...relay }, later, { ...notice }],
        rows,
      ),
    ).toEqual([{ rowId: "host", items: [relay, notice, later] }]);
  });
});

describe("droppedMessagesAtTurnEnds", () => {
  const dropped = [relay];

  it("puts each notice under the last row of its turn, as the same list", () => {
    const ends = droppedMessagesAtTurnEnds(
      [
        { id: "host", role: "user" },
        // A live reply has the id of its Run.
        { id: "run-1", role: "assistant" },
        { id: "next", role: "user" },
      ],
      [
        { rowId: "host", items: dropped },
        { rowId: "next", items: dropped },
      ],
    );

    expect([...ends.keys()]).toEqual([1, 2]);
    expect(ends.get(1)).toBe(dropped);
  });

  it("leaves out a turn that the transcript does not show", () => {
    const messages = [{ id: "host", role: "user" as const }];

    expect(
      droppedMessagesAtTurnEnds(messages, [{ rowId: "other", items: dropped }])
        .size,
    ).toBe(0);
  });
});
