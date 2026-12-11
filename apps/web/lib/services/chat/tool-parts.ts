import type { DynamicToolUIPart, ToolUIPart, UIMessage } from "ai";

/*
 * The AI SDK's two tool-part helpers, with its contract. They live here
 * because a runtime import from "ai" puts the whole SDK (about 90 KB
 * compressed) into the chat page's first chunks; the web app otherwise
 * imports only types from it (`chat-bundle-boundary.test.ts` keeps it so).
 */

type MessagePart = UIMessage["parts"][number];

export function isToolUIPart(
  part: MessagePart,
): part is ToolUIPart | DynamicToolUIPart {
  return part.type.startsWith("tool-") || part.type === "dynamic-tool";
}

export function getToolName(part: ToolUIPart | DynamicToolUIPart): string {
  return part.type === "dynamic-tool"
    ? part.toolName
    : part.type.split("-").slice(1).join("-");
}
