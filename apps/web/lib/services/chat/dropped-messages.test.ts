import { describe, expect, it } from "vitest";

import { droppedRelay } from "./context-part-fixtures";
import {
  droppedMessagesAtTurnEnds,
  groupDroppedMessages,
} from "./dropped-messages";

const relay = { ...droppedRelay, runId: "run-1", messageId: "host" };

const rows = [
  { id: "earlier", inReplyTo: null },
  { id: "host", inReplyTo: null },
  { id: "reply", inReplyTo: "host" },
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

  it("keeps one of each Run and kind", () => {
    const notice = { ...relay, kind: "failure" as const };
    const regenerated = { ...relay, runId: "run-2" };

    expect(
      groupDroppedMessages(
        [relay, notice, { ...relay }, regenerated, { ...notice }],
        rows,
      ),
    ).toEqual([{ rowId: "host", items: [relay, notice, regenerated] }]);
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
