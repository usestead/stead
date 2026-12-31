import { QueryClient } from "@tanstack/react-query";
import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import {
  isDeferredToolPart,
  seedToolBodies,
  toolBodyQueryKeys,
  withToolBody,
} from "./tool-bodies";
import { isToolUIPart } from "./tool-parts";

const RUN_ID = "11111111-1111-4111-8111-111111111111";
const SOURCE = { chatId: "chat-1", messageId: "reply-1", runId: RUN_ID };

type StoredPart = {
  type: string;
  toolCallId: string;
  state: string;
  toolName?: string;
  bodyDeferred?: boolean;
  input: { command: string; cwd?: string };
  output?: string;
  errorText?: string;
};

function message(
  id: string,
  parts: ReadonlyArray<StoredPart>,
  runId?: string,
): UIMessage {
  return {
    id,
    role: "assistant",
    metadata: runId === undefined ? undefined : { seq: 2, usage: { runId } },
    // SAFETY: a stored reply's parts are opaque JSON that the app reads as UI
    // message parts; the fixtures use the shapes the history returns.
    parts: [...parts] as UIMessage["parts"],
  };
}

const label = (toolCallId: string) => ({
  type: "tool-bash",
  toolCallId,
  state: "output-available",
  bodyDeferred: true,
  input: { command: "pnpm test" },
});

const liveCall = (
  toolCallId: string,
  outcome: { state: string; output?: string; errorText?: string },
) => ({
  type: "dynamic-tool",
  toolName: "bash",
  toolCallId,
  input: { command: "pnpm test", cwd: "/work" },
  ...outcome,
});

function toolPart(part: StoredPart) {
  const [first] = message("m", [part]).parts;

  if (first === undefined || !isToolUIPart(first)) {
    throw new Error("Expected a tool part");
  }

  return first;
}

describe("tool bodies", () => {
  it("recognizes only a part that the history shortened", () => {
    expect(isDeferredToolPart(toolPart(label("call-1")))).toBe(true);
    expect(
      isDeferredToolPart(toolPart({ ...label("call-1"), bodyDeferred: false })),
    ).toBe(false);
    expect(
      isDeferredToolPart(
        toolPart(liveCall("call-1", { state: "input-available" })),
      ),
    ).toBe(false);
  });

  it("replaces every preview, also one that the body does not have", () => {
    const part = toolPart({
      ...label("call-1"),
      output: "cut",
      errorText: "cut",
    });

    expect(withToolBody(part, { input: { command: "full" } })).toMatchObject({
      toolCallId: "call-1",
      input: { command: "full" },
      output: undefined,
      errorText: undefined,
    });
  });

  it("keeps the bodies of the settled calls that a stored reply shortened", () => {
    const client = new QueryClient();

    seedToolBodies(
      client,
      "chat-1",
      [
        message(RUN_ID, [
          liveCall("call-1", { state: "output-available", output: "full" }),
          liveCall("call-2", { state: "output-error", errorText: "failed" }),
          liveCall("call-3", { state: "input-available" }),
          liveCall("call-4", { state: "output-available", output: "small" }),
        ]),
      ],
      [
        message(
          "reply-1",
          [
            label("call-1"),
            label("call-2"),
            label("call-3"),
            { ...label("call-4"), bodyDeferred: undefined },
          ],
          RUN_ID,
        ),
        // Another reply of the Chat, which this page did not see live.
        message("reply-0", [label("call-1")], undefined),
      ],
    );

    const body = (toolCallId: string) =>
      client.getQueryData(toolBodyQueryKeys.body(SOURCE, toolCallId));

    expect(body("call-1")).toEqual({
      input: { command: "pnpm test", cwd: "/work" },
      output: "full",
    });
    expect(body("call-2")).toEqual({
      input: { command: "pnpm test", cwd: "/work" },
      output: undefined,
      errorText: "failed",
    });
    expect(body("call-3")).toBeUndefined();
    expect(client.getQueryCache().getAll()).toHaveLength(2);
  });

  it("never gives the body of one reply of a Run to another", () => {
    // A steer ends a segment, so one Run stores several replies, and a provider
    // can number its calls from the start of each response.
    const liveReply = message(RUN_ID, [
      liveCall("call-1", { state: "output-available", output: "second" }),
    ]);

    const first = message("reply-0", [label("call-1")], RUN_ID);
    const second = message("reply-1", [label("call-1")], RUN_ID);

    const cached = (
      live: ReadonlyArray<UIMessage>,
      stored: ReadonlyArray<UIMessage>,
    ) => {
      const client = new QueryClient();
      seedToolBodies(client, "chat-1", live, stored);

      return client
        .getQueryCache()
        .getAll()
        .map(({ queryKey }) => queryKey[2]);
    };

    // The first reply is in the log already, as after an ordinary steer.
    expect(cached([first, liveReply], [first, second])).toEqual(["reply-1"]);
    // Both arrive in one read.
    expect(cached([liveReply], [first, second])).toEqual(["reply-1"]);
    // The second one is still live.
    expect(cached([first, liveReply], [first, liveReply])).toEqual([]);
  });
});
