import {
  getToolName as sdkGetToolName,
  isToolUIPart as sdkIsToolUIPart,
  type UIMessage,
} from "ai";
import { describe, expect, it } from "vitest";

import { getToolName, isToolUIPart } from "./tool-parts";

type Part = UIMessage["parts"][number];

const PARTS: Array<Part> = [
  { type: "text", text: "hello" },
  { type: "reasoning", text: "thinking" },
  { type: "step-start" },
  { type: "data-context", data: { v: 1 } },
  {
    type: "tool-read",
    toolCallId: "call-1",
    state: "input-available",
    input: {},
  },
  {
    type: "tool-web-search",
    toolCallId: "call-2",
    state: "output-available",
    input: {},
    output: {},
  },
  {
    type: "dynamic-tool",
    toolName: "mcp__server__lookup",
    toolCallId: "call-3",
    state: "input-available",
    input: {},
  },
];

// These helpers replace the SDK's at runtime (bundle size); this keeps them
// answering exactly as the SDK does.
describe("tool part helpers", () => {
  it.each(PARTS)("classifies $type like the AI SDK", (part) => {
    expect(isToolUIPart(part)).toBe(sdkIsToolUIPart(part));
  });

  it("names every tool part like the AI SDK", () => {
    const tools = PARTS.filter(isToolUIPart);

    expect(tools.map(getToolName)).toEqual(tools.map(sdkGetToolName));
    expect(tools.map(getToolName)).toEqual([
      "read",
      "web-search",
      "mcp__server__lookup",
    ]);
  });
});
